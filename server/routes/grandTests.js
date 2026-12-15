const express = require('express');
const router = express.Router();
const storage = require('../services/postgresStorage');
const auth = require('../middleware/auth');
const checkRole = require('../middleware/role');
const supabaseQuestions = require('../services/supabaseQuestions');

// @route   POST /api/grand-tests
// @desc    Create Grand Test paper metadata
// @access  Admin
router.post('/', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { title, code, examType, academicYearLevel, subject } = req.body;
        const gtPaper = await storage.saveGrandTest({
            title,
            code,
            examType,
            academicYearLevel,
            subject: subject || 'Mixed',
            templateId: req.body.templateId || null,
            uploadedBy: req.user.id
        });
        res.json(gtPaper);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   GET /api/grand-tests
// @desc    Get all Grand Test papers
// @access  Admin
router.get('/', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const papers = await storage.getGrandTests();
        res.json(papers);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// ── Grand test papers from the QBP control question bank (read-only) ──────────────────────────────────────────────
const grandTestLibrary = require('../services/grandTestLibrary');
const libraryError = (res, err) => {
    if (err && err.code === 'QBP_NOT_CONFIGURED') return res.status(503).json({ msg: err.message });
    console.error('[GRAND TEST LIBRARY]', err && err.stack ? err.stack : err);
    // staff see why (e.g. "Invalid API key", a timeout) so the cause can be fixed instead of guessed
    const why = err && err.message ? ` (${String(err.message).slice(0, 200)})` : '';
    return res.status(502).json({ msg: `Could not read the grand test papers right now. Please try again.${why}` });
};

// @route   GET /api/grand-tests/library
// @desc    Every grand test paper in the question bank: name, reference, exam, subjects, marks, duration (no questions)
// @access  Admin / Teacher
router.get('/library', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        // ?kind=gt (grand tests) or ?kind=pyq (previous-year papers); both when not given
        const kind = ['gt', 'pyq'].includes(req.query.kind) ? req.query.kind : null;
        const papers = await grandTestLibrary.listPapers({ fresh: req.query.fresh === 'true' });
        res.json({ papers: kind ? papers.filter(p => p.kind === kind) : papers });
    } catch (err) { libraryError(res, err); }
});

// @route   GET /api/grand-tests/library/:id
// @desc    One grand test paper with all its questions, answers, solutions, chapters and concepts
// @access  Admin / Teacher
router.get('/library/:id', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const paper = await grandTestLibrary.getPaper(req.params.id);
        if (!paper) return res.status(404).json({ msg: 'Grand test paper not found.' });
        res.json(paper);
    } catch (err) { libraryError(res, err); }
});

// @route   POST /api/grand-tests/library/:id/online-exam
// @desc    Gives a grand test paper to students as an online practice exam (same questions, same order, same marks)
// @access  Admin
router.post('/library/:id/online-exam', [auth, checkRole(['admin'])], async (req, res) => {
    try {
        const paper = await grandTestLibrary.getPaper(req.params.id);
        if (!paper) return res.status(404).json({ msg: 'Grand test paper not found.' });
        const ids = paper.subjects.flatMap(s => s.ids);
        if (!ids.length) return res.status(400).json({ msg: 'This grand test paper has no questions.' });
        const marks = paper.subjects[0] ? paper.subjects[0].marks : 4;
        const negative = paper.subjects[0] ? paper.subjects[0].negative : 1;
        const exam = await storage.createExam({
            title: `${paper.name} · ${paper.reference}`,
            examType: paper.exam,
            classes: ['11', '12'],
            duration_minutes: Number(req.body && req.body.duration_minutes) || paper.duration,
            start_time: null,
            end_time: null,
            instructions: `${paper.name} (${paper.reference}). ${ids.length} questions, ${paper.duration} minutes. +${marks} for a correct answer${negative ? `, −${negative} for a wrong answer` : ''}. Practice test.`,
            questions: ids,
            totalQuestions: ids.length,
            status: 'live',
            isOnlineVisible: true,
            createdBy: req.user.id,
        });
        res.json({ msg: 'The grand test is now an online practice exam for students.', exam });
    } catch (err) { libraryError(res, err); }
});

// @route   GET /api/grand-tests/:id
// @desc    Get a single Grand Test paper details
// @access  Admin
router.get('/:id', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const papers = await storage.getGrandTests();
        const paper = papers.find(p => String(p._id || p.id) === String(req.params.id));
        if (!paper) return res.status(404).json({ msg: 'Grand Test not found' });
        res.json(paper);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   PUT /api/grand-tests/:id
// @desc    Update Grand Test paper metadata
// @access  Admin
router.put('/:id', [auth, checkRole(['admin'])], async (req, res) => {
    try {
        // Used to INSERT a new row on every update; now updates the row in place.
        // The table has no column for a linked template, so that field cannot be stored yet.
        if (req.body && req.body.templateId) {
            return res.status(409).json({ msg: 'Linking a template to a Grand Test needs a database migration that has not been applied yet (see docs/AUDIT_AND_CHANGELOG.md).' });
        }
        const paper = await storage.updateGrandTest(req.params.id, req.body || {});
        if (!paper) return res.status(404).json({ msg: 'Grand Test not found' });
        res.json(paper);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   DELETE /api/grand-tests/:id
// @desc    Delete a Grand Test paper
// @access  Admin
router.delete('/:id', [auth, checkRole(['admin'])], async (req, res) => {
    try {
        // This route used to answer "deleted" without deleting anything.
        const removed = await storage.deleteGrandTest(req.params.id);
        if (!removed) return res.status(404).json({ msg: 'Grand Test not found' });
        res.json({ msg: 'Grand Test paper deleted.' });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   POST /api/grand-tests/parse-text
// @desc    Use Gemini AI to parse raw pasted text into structured questions
// @access  Admin
router.post('/parse-text', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { text, examType, subject } = req.body;
        if (!text) return res.status(400).json({ msg: 'Text is required for parsing' });

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            return res.status(500).json({ msg: 'Gemini API Key is not configured.' });
        }

        const prompt = `You are a professional coaching-institute question parser.
Analyze the following pasted exam text containing multiple questions. Extract each question and structure them as a JSON array of question objects.

Each question object must follow this schema structure:
- type: MCQ, ASSERTION_REASON, STATEMENT_BASED, TRUE_FALSE, MATCH_FOLLOWING, NUMERICAL, or DIAGRAM_BASED.
- questionText: The full body of the question (use raw HTML for mathematical symbols, indices, sub/sup, etc. if present in text, e.g. H<sub>2</sub>O).
- options: Array of strings (usually 4 elements, empty for NUMERICAL).
- answer: Correct answer index or exact value (e.g. Option text or A/B/C/D option choice, True/False, or exact number for numerical).
- chapter: Deduce the chapter name if possible, or leave empty if not clear.
- concept: Deduce the specific concept if possible, or leave empty if not clear.
- subConcept: Deduce the sub-concept if possible, or leave empty if not clear.
- level: easy, medium, or hard.
- assertion: (Assertion & Reason only)
- reason: (Assertion & Reason only)
- statements: Array of statement strings (Statement-Based only)
- matchPairs: Array of { left: String, right: String } (Match the Following only)

Output ONLY a valid JSON array of these objects. Do not include markdown code block syntax (like \`\`\`json) or any preamble or explanation. Just return the raw JSON array.

Input Text:
${text}`;

        const fetchResponse = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent`, {
            method: 'POST',
            // the key travels in a header: a key in the URL ends up in server and proxy logs
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }]
            })
        });

        if (!fetchResponse.ok) {
            const err = await fetchResponse.json();
            return res.status(502).json({ msg: 'Gemini parsing failed', error: err });
        }

        const data = await fetchResponse.json();
        let rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        
        // Clean up markdown wrapper if returned
        rawJson = rawJson.replace(/```json/g, '').replace(/```/g, '').trim();

        try {
            const parsedQuestions = JSON.parse(rawJson);
            res.json(parsedQuestions);
        } catch (parseErr) {
            console.error('Failed to parse Gemini output:', rawJson);
            res.status(500).json({ msg: 'Gemini returned invalid JSON structure.', rawResponse: rawJson });
        }
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   POST /api/grand-tests/:id/import
// @desc    Import confirmed questions list and link them to the GT paper
// @access  Admin
router.post('/:id/import', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    // Grand Test questions were stored through MongoDB models (GrandTestPaper, Question) that this route
    // never imported, so it always failed with a ReferenceError, and the PostgreSQL tables have no place
    // to keep a Grand Test's questions. Say so instead of returning an opaque 500.
    return res.status(501).json({ msg: 'This feature is not available: Grand Test questions need a database migration that has not been applied yet (see docs/AUDIT_AND_CHANGELOG.md).' });
    try {
        const { questions } = req.body;
        if (!Array.isArray(questions)) return res.status(400).json({ msg: 'Questions array is required.' });

        const gtPaper = await GrandTestPaper.findById(req.params.id);
        if (!gtPaper) return res.status(404).json({ msg: 'Grand Test paper not found.' });

        const importedIds = [];
        const duplicateWarnings = [];

        for (let i = 0; i < questions.length; i++) {
            const q = questions[i];
            
            // Check for duplicate check similarity (questionText similarity)
            const duplicate = await Question.findOne({
                questionText: q.questionText,
                subject: q.subject || gtPaper.subject
            });

            if (duplicate && !req.body.importAnyway) {
                duplicateWarnings.push({ index: i, text: q.questionText, duplicateId: duplicate._id });
                continue;
            }

            // Generate unique question ID
            const count = await Question.countDocuments();
            const subjectCode = (q.subject || gtPaper.subject || 'GEN').substring(0,3).toUpperCase();
            const questionId = `Q-${subjectCode}-GT-${Date.now()}-${count + 1}-${i}`;

            const newQ = new Question({
                questionId,
                subject: q.subject || gtPaper.subject || 'Chemistry',
                classes: q.classes || [gtPaper.examType], // e.g. ['NEET'] or ['JEE']
                chapter: q.chapter || 'General',
                concept: q.concept || 'General',
                subConcept: q.subConcept || '',
                level: q.level || 'medium',
                type: q.type || 'MCQ',
                questionText: q.questionText,
                options: q.options || [],
                answer: String(q.answer || ''),
                assertion: q.assertion || '',
                reason: q.reason || '',
                statements: q.statements || [],
                matchPairs: q.matchPairs || [],
                numericalTolerance: q.numericalTolerance || 0,
                imageUrl: q.imageUrl || '',
                solutionText: q.solutionText || '',
                
                // GT Source metadata
                sourceType: 'GT',
                sourcePaperId: gtPaper._id,
                sourceModel: 'GrandTestPaper',
                sourcePaperName: gtPaper.title,
                sourceExam: gtPaper.examType,
                sourceDisplayCode: `${gtPaper.code}`,
                academicYearLevel: gtPaper.academicYearLevel,
                createdBy: req.user.id
            });

            await newQ.save();
            importedIds.push(newQ._id);
        }

        if (duplicateWarnings.length > 0 && !req.body.importAnyway) {
            return res.json({
                msg: 'Potential duplicates found.',
                duplicates: duplicateWarnings,
                importedCount: importedIds.length
            });
        }

        // Link new question IDs to GrandTestPaper
        gtPaper.questions = [...gtPaper.questions, ...importedIds];
        await gtPaper.save();

        res.json({
            msg: `Successfully imported ${importedIds.length} questions.`,
            questionsCount: gtPaper.questions.length
        });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   DELETE /api/grand-tests/:id/questions/:questionId
// @desc    Remove a question from a Grand Test
// @access  Admin
router.delete('/:id/questions/:questionId', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    // Grand Test questions were stored through MongoDB models (GrandTestPaper, Question) that this route
    // never imported, so it always failed with a ReferenceError, and the PostgreSQL tables have no place
    // to keep a Grand Test's questions. Say so instead of returning an opaque 500.
    return res.status(501).json({ msg: 'This feature is not available: Grand Test questions need a database migration that has not been applied yet (see docs/AUDIT_AND_CHANGELOG.md).' });
    try {
        const gtPaper = await GrandTestPaper.findById(req.params.id);
        if (!gtPaper) return res.status(404).json({ msg: 'Grand Test paper not found.' });

        // Remove from questions array
        gtPaper.questions = gtPaper.questions.filter(qId => qId.toString() !== req.params.questionId);
        await gtPaper.save();

        // Delete the question itself if it is a GT question
        await Question.deleteOne({ _id: req.params.questionId });

        res.json({ msg: 'Question removed from Grand Test.', questionsCount: gtPaper.questions.length });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   POST /api/grand-tests/:id/questions/:oldQuestionId/replace
// @desc    Replace a question in a Grand Test with a question from the DB
// @access  Admin / Teacher
router.post('/:id/questions/:oldQuestionId/replace', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    // Grand Test questions were stored through MongoDB models (GrandTestPaper, Question) that this route
    // never imported, so it always failed with a ReferenceError, and the PostgreSQL tables have no place
    // to keep a Grand Test's questions. Say so instead of returning an opaque 500.
    return res.status(501).json({ msg: 'This feature is not available: Grand Test questions need a database migration that has not been applied yet (see docs/AUDIT_AND_CHANGELOG.md).' });
    try {
        const { dbQuestionId, source } = req.body;
        if (!dbQuestionId) return res.status(400).json({ msg: 'Database question ID is required.' });

        const gtPaper = await GrandTestPaper.findById(req.params.id);
        if (!gtPaper) return res.status(404).json({ msg: 'Grand Test paper not found.' });

        // Verify old question is in the paper
        const oldIndex = gtPaper.questions.findIndex(qId => qId.toString() === req.params.oldQuestionId);
        if (oldIndex === -1) {
            return res.status(400).json({ msg: 'Old question not found in this Grand Test.' });
        }

        // Fetch the new question
        const newQuestionData = await supabaseQuestions.getQuestionById(dbQuestionId);
        if (!newQuestionData) return res.status(404).json({ msg: 'Question not found in the question bank.' });
        // a question that cannot print correctly is never put on a paper (the same rule as every generator)
        if (newQuestionData.keyProblem) return res.status(400).json({ msg: 'This question has a problem and cannot be used on a paper until it is corrected in the Question Bank.' });

        // Generate a unique question ID
        const count = await Question.countDocuments();
        const subjectCode = (newQuestionData.subject || gtPaper.subject || 'GEN').substring(0, 3).toUpperCase();
        const questionId = `Q-${subjectCode}-GT-${Date.now()}-${count + 1}`;

        // Create a new MongoDB question document based on the fetched question data
        const newQ = new Question({
            questionId,
            subject: newQuestionData.subject || gtPaper.subject || 'Chemistry',
            classes: newQuestionData.classes || [gtPaper.examType],
            chapter: newQuestionData.chapter || 'General',
            concept: newQuestionData.concept || 'General',
            subConcept: newQuestionData.subConcept || '',
            level: newQuestionData.level || 'medium',
            type: newQuestionData.type || 'MCQ',
            questionText: newQuestionData.questionText || newQuestionData.question || '',
            options: newQuestionData.options || [],
            answer: String(newQuestionData.answer || newQuestionData.correct_option || ''),
            assertion: newQuestionData.assertion || '',
            reason: newQuestionData.reason || '',
            statements: newQuestionData.statements || [],
            matchPairs: newQuestionData.matchPairs || [],
            numericalTolerance: newQuestionData.numericalTolerance || 0,
            imageUrl: newQuestionData.imageUrl || '',
            solutionText: newQuestionData.solutionText || newQuestionData.solution_text || '',
            
            sourceType: 'GT',
            sourcePaperId: gtPaper._id,
            sourceModel: 'GrandTestPaper',
            sourcePaperName: gtPaper.title,
            sourceExam: gtPaper.examType,
            sourceDisplayCode: `${gtPaper.code}`,
            academicYearLevel: gtPaper.academicYearLevel,
            createdBy: req.user.id
        });

        await newQ.save();

        // Update Grand Test paper
        gtPaper.questions[oldIndex] = newQ._id;
        await gtPaper.save();

        // Delete the old question document from MongoDB if it is a GT question
        await Question.deleteOne({ _id: req.params.oldQuestionId });

        res.json({ msg: 'Question replaced successfully.', newQuestion: newQ });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

module.exports = router;
