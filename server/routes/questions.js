const express = require('express');
const router = express.Router();
const multer = require('multer');
const auth = require('../middleware/auth');
const checkRole = require('../middleware/role');
const { sanitizeHtml, sanitizeArray } = require('../utils/sanitize');
const supabaseQuestions = require('../services/supabaseQuestions');
const { sameSubjectArea } = require('../services/accessRules');

const { storage } = require('../config/cloudinary');

const upload = multer({
    storage,
    limits: { fileSize: 10 * 1024 * 1024 }, // 10 MB max
    fileFilter: (req, file, cb) => {
        if (file.mimetype.startsWith('image/')) cb(null, true);
        else cb(new Error('Only image files are allowed'), false);
    }
});

// @route   POST /api/questions
// @desc    Add a question to Supabase Question Bank
// @access  Teacher / Admin
router.post('/', [auth, checkRole(['admin', 'teacher']), upload.fields([{ name: 'image', maxCount: 1 }, { name: 'solutionImage', maxCount: 1 }])], async (req, res) => {
    try {
        const allowedFields = [
            'questionText','type','subject','classes','chapter','concept',
            'subConcept','level','answer','options','solutionText','imageUrl',
            'solutionImageUrl','assertion','reason','sourceType','sourceExam',
            'questionTextTranslation', 'optionsTranslation'
        ];

        // Teacher's subject is always from their token — not from request body
        const subject = req.user.role === 'admin' ? (req.body.subject || 'Chemistry') : req.user.subject;

        const questionData = {
            subject,
            createdBy: req.user.id
        };
        allowedFields.forEach(f => {
            if (req.body[f] !== undefined) questionData[f] = req.body[f];
        });
        questionData.subject = subject;

        // Sanitize HTML fields
        if (questionData.questionText) questionData.questionText = sanitizeHtml(questionData.questionText);
        if (questionData.solutionText) questionData.solutionText = sanitizeHtml(questionData.solutionText);
        if (questionData.questionTextTranslation) questionData.questionTextTranslation = sanitizeHtml(questionData.questionTextTranslation);

        if (questionData.options) {
            if (typeof questionData.options === 'string') {
                try { questionData.options = JSON.parse(questionData.options); } catch(e) {}
            }
            questionData.options = sanitizeArray(questionData.options);
        }

        if (questionData.optionsTranslation) {
            if (typeof questionData.optionsTranslation === 'string') {
                try { questionData.optionsTranslation = JSON.parse(questionData.optionsTranslation); } catch(e) {}
            }
            questionData.optionsTranslation = sanitizeArray(questionData.optionsTranslation);
        }

        if (req.body.classes) {
            if (typeof req.body.classes === 'string') {
                if (req.body.classes.startsWith('[')) {
                    try { questionData.classes = JSON.parse(req.body.classes); } catch(e) { questionData.classes = [req.body.classes]; }
                } else {
                    questionData.classes = req.body.classes.split(',').map(c => c.trim()).filter(Boolean);
                }
            }
        }

        if (req.files) {
            if (req.files.image && req.files.image[0]) {
                questionData.imageUrl = req.files.image[0].path;
            }
            if (req.files.solutionImage && req.files.solutionImage[0]) {
                questionData.solutionImageUrl = req.files.solutionImage[0].path;
            }
        }

        const question = await supabaseQuestions.createQuestion(questionData, req.user.id, req.user.name || 'User');
        res.json(question);
    } catch (err) {
        console.error('Add question error:', err.message);
        res.status(500).json({ msg: 'Server error adding question to Supabase.' });
    }
});

// @route   GET /api/questions
// @desc    Get questions filtered by subject, chapter, type, class from Supabase
// @access  Teacher / Admin
router.get('/', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { classes, chapter, concept, type, subject, search, level, usage, source, examType, exam } = req.query;
        let filters = {};
        if (examType) filters.examType = examType;
        if (exam) filters.exam = exam;

        // Subject-level access control — teachers can access their own subject or mixed subjects for paper generation
        if (req.user.role === 'teacher') {
            if (subject && subject !== 'all') {
                filters.subject = subject;
            } else {
                filters.subject = req.user.subject;
            }
        } else if (subject) {
            filters.subject = subject;
        }

        const classParam = req.query.class || classes;
        if (classParam && classParam !== 'Both' && classParam !== 'all') {
            filters.classes = classParam;
        }
        if (chapter) filters.chapter = chapter;
        if (concept) filters.concept = concept;
        if (type) filters.type = type;
        if (search) filters.search = search;
        if (level) filters.level = level;
        if (usage) filters.usage = usage;
        if (source) filters.source = source;
        if (req.query.excludeIds) filters.excludeIds = req.query.excludeIds;

        // Pagination
        const page = Math.max(1, parseInt(req.query.page) || 1);
        const limit = Math.max(1, Math.min(20000, parseInt(req.query.limit) || (req.query.paginated === 'true' ? 50 : 100)));

        const result = await supabaseQuestions.getQuestions(filters, page, limit);

        // Questions that cannot print correctly (broken maths, identical options, a key that matches nothing ...) are not offered
        // for papers. Only the Question Bank's "needs fixing" screens ask for them (includeProblems=true) so they can be corrected.
        if (req.query.includeProblems !== 'true' && Array.isArray(result.questions)) {
            result.questions = result.questions.filter(q => !q.keyProblem);
        }

        res.setHeader('X-Total-Count', result.pagination.total);
        res.setHeader('X-Total-Pages', result.pagination.pages);

        if (req.query.paginated === 'true') {
            return res.json(result);
        }

        // Return array by default for backward compatibility with frontend components expecting res.data array
        return res.json(result.questions);
    } catch (err) {
        console.error('[QUESTIONS GET] error:', err.message);
        res.status(500).json({ msg: 'Server error fetching questions from Supabase.' });
    }
});

// @route   POST /api/questions/chapter-distribution
// @desc    Auto-assemble questions adhering strictly to per-chapter quotas & difficulty distribution
// @access  Teacher / Admin
router.post('/chapter-distribution', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { classes, chapterQuotas, typeAllocations, difficultyDistribution, sources, concepts, subject: reqSub, examType, exam, excludeIds, seed } = req.body;
        const subject = reqSub || (req.user.role === 'teacher' ? req.user.subject : '');

        if (!subject) {
            return res.status(400).json({ msg: 'subject is required.' });
        }
        if (!chapterQuotas || typeof chapterQuotas !== 'object' || Array.isArray(chapterQuotas)) {
            return res.status(400).json({ msg: 'chapterQuotas object is required.' });
        }
        const validQuotas = {};
        for (const [chapter, qty] of Object.entries(chapterQuotas)) {
            const n = parseInt(qty, 10);
            if (chapter && Number.isFinite(n) && n > 0) validQuotas[chapter] = Math.min(n, 500);
        }
        if (Object.keys(validQuotas).length === 0) {
            return res.status(400).json({ msg: 'Select at least one chapter and request at least one question from it.' });
        }

        const result = await supabaseQuestions.getQuestionsWithChapterQuotas({
            subject,
            classes: classes || req.body.class || 'Both',
            chapterQuotas: validQuotas,
            typeAllocations: typeAllocations && typeof typeAllocations === 'object' ? typeAllocations : null,
            difficultyDistribution: difficultyDistribution && typeof difficultyDistribution === 'object' ? difficultyDistribution : null,
            sources: Array.isArray(sources) && sources.length > 0 ? sources : ['subject', 'qbp_control'],
            concepts: Array.isArray(concepts) ? concepts : [],
            examType: examType || exam || 'CET',
            excludeIds: Array.isArray(excludeIds) ? excludeIds : [],
            seed
        });

        res.json(result);
    } catch (err) {
        console.error('[QUESTIONS CHAPTER-DISTRIBUTION] error:', err.message);
        res.status(500).json({ msg: 'Server error generating chapter-distributed questions.' });
    }
});

// @route   GET /api/questions/repeat-rule
// @desc    When a question may be used again in another paper (set by the admin on the System page)
// @access  Teacher / Admin
router.get('/repeat-rule', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    res.json(await require('../services/questionRepeat').getRule());
});

// @route   POST /api/questions/by-ids
// @desc    The questions with these ids (the simple paper flow loads a paper's questions with this, and only the ones the
//          screen does not have yet). Unknown ids are left out.
// @access  Teacher / Admin
router.post('/by-ids', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const ids = [...new Set((Array.isArray(req.body && req.body.ids) ? req.body.ids : []).map(String).filter(Boolean))].slice(0, 1000);
        if (!ids.length) return res.json({ questions: [] });
        const questions = await supabaseQuestions.getQuestionsByIds(ids);
        res.json({ questions: questions || [] });
    } catch (err) {
        console.error('[QUESTIONS BY-IDS] error:', err.message);
        res.status(500).json({ msg: 'Could not load the questions. Please try again.' });
    }
});

// @route   POST /api/questions/auto-pick
// @desc    Simple paper flow: fill one subject with `count` fresh questions from the chosen chapters / concepts.
//          Never repeats a question already in the paper (by id or by text), prefers questions used in fewer earlier
//          papers, spreads over the chapters, and puts `numericalCount` numerical questions last (JEE).
// @access  Teacher / Admin
router.post('/auto-pick', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { pickQuestions } = require('../services/autoPick');
        const b = req.body || {};
        const subject = String(b.subject || '').trim();
        if (!subject) return res.status(400).json({ msg: 'subject is required.' });
        const count = Math.min(200, Math.max(0, parseInt(b.count, 10) || 0));
        const numericalCount = Math.min(count, Math.max(0, parseInt(b.numericalCount, 10) || 0));
        if (count === 0) return res.json({ questions: [], requested: 0, delivered: 0, shortNumerical: 0, shortOther: 0 });

        const chapters = (Array.isArray(b.chapters) ? b.chapters : []).map(String).filter(Boolean).slice(0, 80);
        const concepts = (Array.isArray(b.concepts) ? b.concepts : []).map(String).filter(Boolean).slice(0, 200);
        const excludeIds = (Array.isArray(b.excludeIds) ? b.excludeIds : []).map(String).filter(Boolean).slice(0, 2000);
        const excludeKeys = (Array.isArray(b.excludeKeys) ? b.excludeKeys : []).map(String).filter(Boolean).slice(0, 2000);
        const klass = ['11', '12'].includes(String(b.classLevel)) ? String(b.classLevel) : null;
        const examType = String(b.examType || '').toUpperCase();
        const levels = (Array.isArray(b.levels) ? b.levels : []).map(l => String(l).toLowerCase()).filter(l => ['easy', 'medium', 'hard'].includes(l));

        // chapterConcepts {chapter: [concepts]}: the concepts ticked in each chapter; a chosen chapter with none ticked gives
        // questions of the whole chapter. Without it, `concepts` applies to every chapter (older screens).
        const chapterConcepts = {};
        if (b.chapterConcepts && typeof b.chapterConcepts === 'object') {
            for (const [ch, list] of Object.entries(b.chapterConcepts).slice(0, 80)) {
                const names = (Array.isArray(list) ? list : []).map(String).filter(Boolean).slice(0, 200);
                if (names.length) chapterConcepts[String(ch)] = names;
            }
        }
        const byChapter = Object.keys(chapterConcepts).length > 0;
        const base = { subject, classes: klass, strictClass: Boolean(klass), randomOrder: true, excludeIds };
        if (concepts.length && !byChapter) base.concept = concepts;
        if (levels.length) base.level = levels;
        const examTag = examType === 'JEE' || examType === 'NEET' ? examType : 'ANY';

        // One random sample per chapter, so a small chapter is not crowded out by a big one.
        const chapterList = chapters.length ? chapters : [null];
        const perChapter = Math.min(400, Math.max(40, Math.ceil(count / chapterList.length) * 10));
        const failed = [];
        const fetchSet = async (extra, size) => {
            const all = [];
            for (let i = 0; i < chapterList.length; i += 4) {
                const part = await Promise.all(chapterList.slice(i, i + 4).map(async ch => {
                    const filters = { ...base, ...extra };
                    if (ch) filters.chapter = [ch];
                    if (ch && chapterConcepts[ch]) filters.concept = chapterConcepts[ch];
                    const r = await supabaseQuestions.getQuestions(filters, 1, size);
                    if (r.dbError && ch) failed.push(ch);
                    return r.questions || [];
                }));
                part.forEach(list => all.push(...list));
            }
            return all;
        };

        // Types and difficulty levels asked for by number.
        const { TYPES, LEVELS } = require('../services/autoPick');
        const TYPE_FILTER = { MCQ: 'mcq', STATEMENT_BASED: 'statement', ASSERTION_REASON: 'assertion', MATCH_FOLLOWING: 'match', DIAGRAM_BASED: 'diagram' };
        const typeCounts = {};
        const levelCounts = {};
        const tc = b.typeCounts && typeof b.typeCounts === 'object' ? b.typeCounts : {};
        const lc = b.levelCounts && typeof b.levelCounts === 'object' ? b.levelCounts : {};
        for (const t of TYPES) { const n = Math.max(0, parseInt(tc[t], 10) || 0); if (n) typeCounts[t] = Math.min(count, n); }
        for (const l of LEVELS) { const n = Math.max(0, parseInt(lc[l], 10) || 0); if (n) levelCounts[l] = Math.min(count, n); }

        // Every sample is fetched at the same time: the general one, the numericals, and one per rare type / level asked for
        // (normal MCQs and medium questions are most of the bank, so the general sample already has plenty of them).
        const extraSize = (n) => Math.min(200, Math.max(30, Math.ceil(n / chapterList.length) * 10));
        const jobs = [fetchSet({ examType: examTag }, perChapter)];
        if (numericalCount > 0) jobs.push(fetchSet({ examType: 'ANY', type: 'numerical' }, Math.min(200, Math.max(30, numericalCount * 10))));
        for (const [t, n] of Object.entries(typeCounts)) if (t !== 'MCQ') jobs.push(fetchSet({ examType: 'ANY', type: TYPE_FILTER[t] }, extraSize(n)));
        for (const [l, n] of Object.entries(levelCounts)) if (l !== 'medium') jobs.push(fetchSet({ examType: 'ANY', level: [l] }, extraSize(n)));
        let candidates = (await Promise.all(jobs)).flat();
        // Not enough questions carry this exam's tag: widen to the whole JEE + NEET bank (preferred ones stay first).
        if (examTag !== 'ANY' && candidates.filter(q => !q.keyProblem).length < count * 2) {
            candidates = candidates.concat(await fetchSet({ examType: 'ANY' }, perChapter));
        }
        // a chapter filter on the database can widen for unknown biology chapter names; keep only the chosen chapters
        if (chapters.length) {
            const { canonicalizeChapter } = require('../config/subjectDatabases');
            const wanted = new Set(chapters.map(c => canonicalizeChapter(c).toLowerCase()));
            candidates = candidates.filter(q => wanted.has(String(q.chapter || '').toLowerCase()));
        }
        // only the exact concepts ticked (in the chapters where some were ticked)
        const conceptOk = (() => {
            const low = (x) => String(x || '').trim().toLowerCase();
            if (byChapter) {
                const { canonicalizeChapter } = require('../config/subjectDatabases');
                const map = new Map(Object.entries(chapterConcepts).map(([ch, list]) => [low(canonicalizeChapter(ch)), new Set(list.map(low))]));
                return (q) => { const set = map.get(low(q.chapter)); return !set || set.has(low(q.concept)); };
            }
            if (concepts.length) { const set = new Set(concepts.map(low)); return (q) => set.has(low(q.concept)); }
            return null;
        })();
        if (conceptOk) candidates = candidates.filter(conceptOk);

        // the college's repeat rule: questions used in another paper too recently (or ever, for "never") are left out
        const repeat = require('../services/questionRepeat');
        const rule = await repeat.getRule();
        const blocked = await repeat.blockedIds([...new Set(candidates.map(q => String(q._id || q.id)))], { paperId: b.paperId || null, rule });
        const beforeRule = candidates.length;
        if (blocked.size) candidates = candidates.filter(q => !blocked.has(String(q._id || q.id)));
        const leftOutByRule = beforeRule - candidates.length;

        const { canonicalizeChapter: canon } = require('../config/subjectDatabases');
        const result = pickQuestions({ candidates, count, numericalCount, chapters: chapters.map(c => canon(c)), excludeIds, excludeKeys, typeCounts, levelCounts });
        if (failed.length) result.warning = `Could not reach the question database for: ${[...new Set(failed)].join(', ')}. Please try again.`;
        result.repeatRule = rule.days;
        result.leftOutByRule = leftOutByRule;
        res.json(result);
    } catch (err) {
        console.error('[QUESTIONS AUTO-PICK] error:', err.message);
        res.status(500).json({ msg: 'Could not pick questions right now. Please try again.' });
    }
});

// @route   GET /api/questions/meta
// @desc    Get metadata (total count, distinct chapters, distinct topics) for subject & class
// @access  Teacher / Admin
router.get('/meta', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const subject = req.query.subject || (req.user.role === 'teacher' ? req.user.subject : '');
        const klass = req.query.class || req.query.classes || null;
        const meta = await supabaseQuestions.getSubjectMetadata(subject, klass);
        // Metric privacy: omit overall question count
        const sanitized = {
            chapters: meta.chapters || [],
            concepts: meta.concepts || []
        };
        res.json(sanitized);
    } catch (err) {
        console.error('[QUESTIONS META] error:', err.message);
        res.status(500).json({ msg: 'Server error fetching metadata.' });
    }
});
// @route   GET /api/questions/daily-stats
// @desc    Redacted for strict institutional metric privacy
// @access  Teacher / Admin
router.get('/daily-stats', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    res.json({
        totalQuestions: null,
        addedToday: null,
        subjectsToday: {},
        databases: [],
        dailyTimeline: []
    });
});

// @route   GET /api/questions/:id
// @desc    Get a single question by ID from the question bank
// @access  Teacher / Admin
router.get('/:id', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const question = await supabaseQuestions.getQuestionById(req.params.id);
        if (!question) return res.status(404).json({ msg: 'Question not found.' });

        if (req.user.role !== 'admin' && !sameSubjectArea(question.subject, req.user.subject)) {
            return res.status(403).json({ msg: 'Access denied: this question belongs to a different subject.' });
        }

        res.json(question);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error fetching question.' });
    }
});

// @route   DELETE /api/questions/:id
// @desc    Delete a question from the question bank
// @access  Teacher / Admin
router.delete('/:id', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const question = await supabaseQuestions.getQuestionById(req.params.id);
        if (!question) return res.status(404).json({ msg: 'Question not found.' });

        if (req.user.role !== 'admin' && !sameSubjectArea(question.subject, req.user.subject)) {
            return res.status(403).json({ msg: 'Access denied: this question belongs to a different subject.' });
        }

        await supabaseQuestions.deleteQuestion(req.params.id);
        res.json({ msg: 'Question removed from Supabase.' });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error deleting question.' });
    }
});

// @route   POST /api/questions/:id/fix
// @desc    Correct the text, options, answer or solution of one bank question (and nothing else about it)
// @access  Teacher (own subject) / Admin
router.post('/:id/fix', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const question = await supabaseQuestions.getQuestionById(req.params.id);
        if (!question) return res.status(404).json({ msg: 'Question not found.' });
        if (req.user.role !== 'admin' && !sameSubjectArea(question.subject, req.user.subject)) {
            return res.status(403).json({ msg: 'Access denied: not authorized to edit this subject question.' });
        }
        const updated = await supabaseQuestions.fixQuestionFields(req.params.id, req.body, req.user.id, req.user.name || 'User');
        if (!updated) return res.status(404).json({ msg: 'Question not found.' });
        res.json(updated);
    } catch (err) {
        if (err.status === 400) return res.status(400).json({ msg: err.message });
        console.error(err.message);
        res.status(500).json({ msg: 'Server error fixing question.' });
    }
});

// @route   POST /api/questions/update/:id
// @desc    Update a question in the question bank
// @access  Teacher / Admin
router.post('/update/:id', [auth, checkRole(['admin', 'teacher']), upload.fields([{ name: 'image', maxCount: 1 }, { name: 'solutionImage', maxCount: 1 }])], async (req, res) => {
    try {
        let question = await supabaseQuestions.getQuestionById(req.params.id);
        if (!question) return res.status(404).json({ msg: 'Question not found.' });

        if (req.user.role !== 'admin' && !sameSubjectArea(question.subject, req.user.subject)) {
            return res.status(403).json({ msg: 'Access denied: not authorized to edit this subject question.' });
        }

        const questionData = { ...req.body };

        const updated = await supabaseQuestions.updateQuestion(req.params.id, questionData, req.user.id, req.user.name || 'User');
        res.json(updated);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server error updating question.' });
    }
});

// @route   POST /api/questions/convert-numerical/:id
// @desc    Convert an MCQ question into a Numerical question (clear options, change type)
// @access  Teacher / Admin
router.post('/convert-numerical/:id', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        {
            // Supabase update
            const question = await supabaseQuestions.getQuestionById(req.params.id);
            if (!question) return res.status(404).json({ msg: 'Question not found in Supabase.' });

            if (req.user.role !== 'admin' && !sameSubjectArea(question.subject, req.user.subject)) {
                return res.status(403).json({ msg: 'Access denied: not authorized to edit this subject question.' });
            }

            // Map and update in Supabase
            const updatedData = {
                type: 'numerical',
                options: [],
                optionsTranslation: [],
                answer: question.answer // Keep the existing correct answer as numerical value
            };

            const updated = await supabaseQuestions.updateQuestion(req.params.id, updatedData, req.user.id, req.user.name || 'User');
            return res.json({ msg: 'Question converted to Numerical successfully.', question: updated });
        }
    } catch (err) {
        console.error('Convert numerical error:', err.message);
        res.status(500).json({ msg: 'Server error converting question to numerical.', error: err.message });
    }
});

// @route   POST /api/questions/:id/generate-variant
// @desc    Use Gemini AI to create a similar variant of a question
// @access  Teacher / Admin
router.post('/:id/generate-variant', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const question = await supabaseQuestions.getQuestionById(req.params.id);

        if (!question) return res.status(404).json({ msg: 'Question not found.' });
        if (req.user.role !== 'admin' && !sameSubjectArea(question.subject, req.user.subject)) {
            return res.status(403).json({ msg: 'Access denied: this question belongs to a different subject.' });
        }

        const apiKey = process.env.GEMINI_API_KEY;
        if (!apiKey) {
            return res.status(500).json({ msg: 'Gemini API Key is not configured.' });
        }

        const prompt = `You are a professional coaching-institute exam editor.
Create a new question that is a VARIANT of the following input question.
The variant must test the exact same concept and sub-concept with the same difficulty level, but should use DIFFERENT numerical values, names, options, or a slightly different context so it is not identical.
Do not change the structure of the options format (MCQ or Numerical, matching the input type).

Input Question:
Type: ${question.type || question.q_type}
Question Text: ${question.questionText || question.question}
Options: ${JSON.stringify(question.options || [])}
Correct Answer: ${question.answer || question.correct_option || question.num_answer}

Provide the output as a clean JSON object following this format:
{
  "questionText": "...",
  "options": ["...", "...", "...", "..."], // Empty if type is numerical
  "answer": "..." // Correct option index value/text or numerical answer
}

Output ONLY this JSON block. Do not include markdown code block formatting (like \`\`\`json) or any explanations.`;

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
            return res.status(502).json({ msg: 'Gemini API call failed', error: err });
        }

        const data = await fetchResponse.json();
        let rawJson = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
        rawJson = rawJson.replace(/```json/g, '').replace(/```/g, '').trim();

        const parsed = JSON.parse(rawJson);

        // Map back to the system question structure
        const variantData = {
            subject: question.subject,
            classes: question.classes,
            chapter: question.chapter,
            concept: question.concept || 'General',
            subConcept: question.subConcept || '',
            level: question.level || 'medium',
            type: question.type || 'MCQ',
            questionText: parsed.questionText,
            options: parsed.options || [],
            answer: String(parsed.answer || ''),
            solutionText: `Variant of question ${question.questionId}`,
            createdBy: req.user.id
        };

        // Save to the question bank
        const newQ = await supabaseQuestions.createQuestion(variantData, req.user.id, req.user.name || 'User');
        return res.json(newQ);
    } catch (err) {
        console.error('Generate variant error:', err);
        res.status(500).json({ msg: 'Server error generating question variant.' });
    }
});

// @route   POST /api/questions/bulk-import
// @desc    Bulk import questions (rows from an Excel / CSV sheet); invalid rows are skipped and reported
// @access  Teacher / Admin
router.post('/bulk-import', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { questions } = req.body;
        if (!Array.isArray(questions)) return res.status(400).json({ msg: 'Questions array is required.' });
        if (questions.length > 5000) return res.status(413).json({ msg: 'Too many rows in one import (limit 5000). Split the file.' });
        const skipped = [];   // { row, reason }: row numbers are the sheet rows (the header is row 1)

        const getValCI = (obj, keys) => {
            const objKeys = Object.keys(obj);
            for (const k of keys) {
                const matchedKey = objKeys.find(ok => ok.toLowerCase().replace(/[\s_-]+/g, '') === k.toLowerCase().replace(/[\s_-]+/g, ''));
                if (matchedKey !== undefined) return obj[matchedKey];
            }
            return undefined;
        };

        const imported = [];
        for (let i = 0; i < questions.length; i++) {
            const q = questions[i];

            if (!q || typeof q !== 'object') { skipped.push({ row: i + 2, reason: 'Row is empty.' }); continue; }
            let qText = getValCI(q, ['questionText', 'question', 'text', 'question_text', 'questioncontent']) || '';
            if (!qText) { skipped.push({ row: i + 2, reason: 'No question text.' }); continue; }

            let qType = getValCI(q, ['type', 'qtype', 'questiontype', 'q_type']) || 'MCQ';

            let options = getValCI(q, ['options']) || [];
            if (typeof options === 'string') {
                try { options = JSON.parse(options); } catch(e) { options = options.split(',').map(o => o.trim()); }
            }
            if (!Array.isArray(options)) options = [];
            if (options.length === 0) {
                const aVal = getValCI(q, ['opt_a', 'option_a', 'optiona', 'a', 'A']);
                const bVal = getValCI(q, ['opt_b', 'option_b', 'optionb', 'b', 'B']);
                const cVal = getValCI(q, ['opt_c', 'option_c', 'optionc', 'c', 'C']);
                const dVal = getValCI(q, ['opt_d', 'option_d', 'optiond', 'd', 'D']);
                if (aVal !== undefined || bVal !== undefined || cVal !== undefined || dVal !== undefined) {
                    options = [aVal || '', bVal || '', cVal || '', dVal || ''].filter(Boolean);
                }
            }

            let answer = String(getValCI(q, ['answer', 'correct_option', 'correct', 'correctoption', 'ans']) || '');
            let classes = getValCI(q, ['classes', 'class', 'classes_level']) || ['12'];
            if (typeof classes === 'string') {
                classes = classes.split(',').map(c => c.trim());
            }

            const transText = getValCI(q, ['questionTextTranslation', 'translation', 'translatedQuestionText', 'translatedQuestion', 'translated_text', 'hindi', 'kannada', 'tamil', 'telugu']) || '';
            let transOptions = getValCI(q, ['optionsTranslation', 'translatedOptions', 'translated_options']) || [];
            if (typeof transOptions === 'string') {
                try { transOptions = JSON.parse(transOptions); } catch(e) { transOptions = transOptions.split(',').map(o => o.trim()); }
            }
            if (transOptions.length === 0) {
                const taVal = getValCI(q, ['trans_opt_a', 'translated_option_a', 'translated_optiona', 'trans_a', 'trans_A']);
                const tbVal = getValCI(q, ['trans_opt_b', 'translated_option_b', 'translated_optionb', 'trans_b', 'trans_B']);
                const tcVal = getValCI(q, ['trans_opt_c', 'translated_option_c', 'translated_optionc', 'trans_c', 'trans_C']);
                const tdVal = getValCI(q, ['trans_opt_d', 'translated_option_d', 'translated_optiond', 'trans_d', 'trans_D']);
                if (taVal !== undefined || tbVal !== undefined || tcVal !== undefined || tdVal !== undefined) {
                    transOptions = [taVal || '', tbVal || '', tcVal || '', tdVal || ''].filter(Boolean);
                }
            }

            // A question that cannot be printed or answered must not enter the bank (the bank review found hundreds of these).
            const isNumericalType = /numer|integer/i.test(String(qType));
            if (!isNumericalType && options.filter(o => String(o).trim()).length < 2) {
                skipped.push({ row: i + 2, reason: 'A multiple-choice question needs at least two options.' });
                continue;
            }
            if (!String(answer).trim()) { skipped.push({ row: i + 2, reason: 'No answer given.' }); continue; }
            const rowSubject = req.user.role === 'admin' ? getValCI(q, ['subject', 'subj']) : req.user.subject;
            if (!rowSubject) { skipped.push({ row: i + 2, reason: 'No subject given.' }); continue; }

            const newQData = {
                questionText: qText,
                type: qType,
                options,
                answer,
                subject: rowSubject,
                chapter: getValCI(q, ['chapter', 'chap']) || 'General',
                concept: getValCI(q, ['concept', 'conc']) || 'General',
                level: getValCI(q, ['level', 'difficulty']) || 'medium',
                solutionText: getValCI(q, ['solutionText', 'solution', 'explanation']) || '',
                classes,
                questionTextTranslation: transText,
                optionsTranslation: transOptions
            };

            try {
                const saved = await supabaseQuestions.createQuestion(newQData, req.user.id, req.user.name || 'User');
                imported.push(saved);
            } catch (rowErr) {
                console.error(`Bulk import row ${i + 2} failed:`, rowErr.message);
                skipped.push({ row: i + 2, reason: 'The question could not be saved.' });
            }
        }

        res.json({
            msg: `Imported ${imported.length} question(s)${skipped.length ? `, skipped ${skipped.length}` : ''}.`,
            count: imported.length,
            skippedCount: skipped.length,
            skipped: skipped.slice(0, 100)
        });
    } catch (err) {
        console.error('Bulk import error:', err);
        res.status(500).json({ msg: 'Server error during bulk question import.' });
    }
});

module.exports = router;
