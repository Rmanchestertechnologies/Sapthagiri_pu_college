const express = require('express');
const { contentDisposition } = require('../utils/contentDisposition');
const { cleanImageUrl } = require('../utils/imageUrl');
const router = express.Router();
const auth = require('../middleware/auth');
const checkRole = require('../middleware/role');
const { canAccessPaper, canDeletePaper, isAllowedImageUrl } = require('../services/accessRules');
const supabaseQuestions = require('../services/supabaseQuestions');
const { createNotification } = require('./notifications');

const storage = require('../services/postgresStorage');

// Helper to record question usage and notify admin
async function handlePaperFinalization(paper, user, exam = null, { notify = true } = {}) {
    try {
        const qList = Array.isArray(paper.questions) ? paper.questions : [];
        if (qList.length > 0) {
            const examTitle = exam ? exam.title : (paper.title || 'Question Paper');
            // the paper's own exam date (papers of the simple flow keep it in metadata.simple), else the commissioned exam's, else today
            const ownDate = paper.metadata && paper.metadata.simple && /^\d{4}-\d{2}-\d{2}/.test(String(paper.metadata.simple.examDate || '')) ? String(paper.metadata.simple.examDate).slice(0, 10) : '';
            const examDate = ownDate || ((exam && exam.examDate) ? new Date(exam.examDate).toISOString().split('T')[0] : new Date().toISOString().split('T')[0]);
            await supabaseQuestions.recordQuestionUsage(
                qList,
                String(paper._id || paper.id),
                user.id,
                user.name || (user.role === 'admin' ? 'Admin' : 'Faculty'),
                examTitle,
                examDate
            );
        }

        if (notify && user && user.role === 'teacher') {
            await createNotification({
                recipient_role: 'admin',
                sender_id: user.id,
                sender_name: user.name || 'Faculty',
                related_paper_id: String(paper._id || paper.id),
                type: 'paper_submission',
                title: 'New Work Submitted for Review',
                message: `Teacher ${user.name || 'Faculty'} submitted ${paper.title || 'Question Paper'} for review.`,
                metadata: {
                    subject: paper.subject,
                    questionsCount: qList.length,
                    examTitle: exam ? exam.title : paper.title,
                    submittedAt: new Date().toISOString()
                }
            });
        }
    } catch (e) {
        console.error('Error in handlePaperFinalization:', e.message);
    }
}

// Helper to populate paper questions from Supabase if stored as IDs
async function populatePaperQuestions(paper) {
    const pObj = paper.toObject ? paper.toObject() : { ...paper };
    if (Array.isArray(pObj.questions) && pObj.questions.length > 0) {
        if (typeof pObj.questions[0] === 'object' && (pObj.questions[0].questionText || pObj.questions[0].question)) {
            return pObj;
        }
        const stringIds = pObj.questions.map(q => (typeof q === 'string' ? q : (q._id || q.id))).filter(Boolean);
        if (stringIds.length > 0 && typeof pObj.questions[0] === 'string') {
            try {
                const fetched = await supabaseQuestions.getQuestionsByIds(stringIds);
                if (fetched && fetched.length > 0) {
                    const fetchedMap = new Map(fetched.map(q => [(q._id || q.id).toString(), q]));
                    const ordered = stringIds.map(id => fetchedMap.get(id.toString())).filter(Boolean);
                    pObj.questions = ordered.length > 0 ? ordered : fetched;
                } else if (Array.isArray(pObj.questionObjects) && pObj.questionObjects.length > 0) {
                    pObj.questions = pObj.questionObjects;
                }
            } catch (fetchErr) {
                console.error('Error populating paper questions:', fetchErr.message);
                if (Array.isArray(pObj.questionObjects) && pObj.questionObjects.length > 0) {
                    pObj.questions = pObj.questionObjects;
                }
            }
        }
    } else if (Array.isArray(pObj.questionObjects) && pObj.questionObjects.length > 0) {
        pObj.questions = pObj.questionObjects;
    }
    return pObj;
}

// Many papers at once (the admin list and the older-papers list): every question id of every paper is fetched in ONE batch
// instead of a batch per paper, then each paper gets its own questions back in its own order.
async function populateManyPapers(papers) {
    const objs = papers.map(p => (p && p.toObject ? p.toObject() : { ...p }));
    const needs = (o) => Array.isArray(o.questions) && o.questions.length > 0 && typeof o.questions[0] === 'string';
    const allIds = [...new Set(objs.filter(needs).flatMap(o => o.questions.filter(q => typeof q === 'string')))];
    let byId = new Map();
    if (allIds.length) {
        try {
            const fetched = await supabaseQuestions.getQuestionsByIds(allIds);
            byId = new Map((fetched || []).map(q => [String(q._id || q.id), q]));
        } catch (e) {
            console.error('Error populating papers:', e.message);
        }
    }
    return objs.map(o => {
        if (needs(o)) {
            const ordered = o.questions.map(id => byId.get(String(id))).filter(Boolean);
            if (ordered.length) o.questions = ordered;
            else if (Array.isArray(o.questionObjects) && o.questionObjects.length) o.questions = o.questionObjects;
        } else if ((!Array.isArray(o.questions) || o.questions.length === 0) && Array.isArray(o.questionObjects) && o.questionObjects.length) {
            o.questions = o.questionObjects;
        }
        return o;
    });
}

// Load a paper and check that the caller may use it. Sends the 404/403 itself and returns null on refusal.
// (A teacher asking for somebody else's paper gets 404, so paper ids cannot be probed.)
async function loadPaperFor(req, res, { forDelete = false } = {}) {
    const paper = await storage.getPaperById(req.params.id);
    if (!paper) { res.status(404).json({ msg: 'Paper not found' }); return null; }
    let ok;
    if (forDelete) {
        ok = canDeletePaper(req.user, paper);
    } else {
        const examId = paper.examId || paper.exam_id;
        let exam = null;
        if (req.user.role !== 'admin' && examId) {
            try { exam = await storage.getExamById(examId); } catch (e) { exam = null; }
        }
        ok = canAccessPaper(req.user, paper, exam);
    }
    if (!ok) { res.status(404).json({ msg: 'Paper not found' }); return null; }
    return paper;
}

// In-memory cache for proxied diagram buffers to eliminate duplicate upstream fetches and ECONNRESET drops
const imageBufferCache = new Map();

// @route   GET /api/papers/proxy-image
// @desc    Guaranteed fallback image proxy for diagrams (bypasses ad-blockers, CORS taint, and mobile network errors)
// @access  Public
router.get('/proxy-image', async (req, res) => {
    try {
        const targetUrl = cleanImageUrl(req.query.url);
        if (!targetUrl || typeof targetUrl !== 'string') {
            return res.status(400).send('Missing url parameter');
        }
        // Open-relay guard: only https image hosts we use (Cloudinary, Supabase storage, IMAGE_PROXY_HOSTS).
        if (!isAllowedImageUrl(targetUrl, String(process.env.IMAGE_PROXY_HOSTS || '').split(','))) {
            return res.status(400).send('This image host is not allowed.');
        }

        // Return from memory cache if already fetched
        if (imageBufferCache.has(targetUrl)) {
            const cached = imageBufferCache.get(targetUrl);
            res.setHeader('Content-Type', cached.contentType);
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
            res.setHeader('Access-Control-Allow-Origin', '*');
            return res.send(cached.buffer);
        }

        let buffer = null;
        let contentType = 'image/jpeg';
        let lastErr = null;

        // Retry up to 3 times on ECONNRESET / TLS drops
        for (let attempt = 1; attempt <= 3; attempt++) {
            try {
                const upstream = await fetch(targetUrl, {
                    headers: {
                        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36'
                    },
                    redirect: 'error',                       // a redirect could leave the allow-list
                    signal: AbortSignal.timeout(15000)
                });
                if (upstream.ok) {
                    contentType = upstream.headers.get('content-type') || 'image/jpeg';
                    if (!/^image\//i.test(contentType)) { lastErr = new Error('Not an image'); break; }
                    const declared = Number(upstream.headers.get('content-length'));
                    if (declared > 15 * 1024 * 1024) { lastErr = new Error('Image too large'); break; }
                    buffer = Buffer.from(await upstream.arrayBuffer());
                    if (buffer.length > 15 * 1024 * 1024) { buffer = null; lastErr = new Error('Image too large'); }
                    break;
                }
            } catch (fetchErr) {
                lastErr = fetchErr;
                if (attempt < 3) {
                    await new Promise(resolve => setTimeout(resolve, 150 * attempt));
                }
            }
        }

        if (!buffer) {
            console.error('Image proxy fetch failed after 3 attempts:', lastErr ? lastErr.message : 'Unknown');
            return res.status(502).send('Failed to fetch image upstream');
        }

        // Keep in cache (cap cache at 500 items)
        if (imageBufferCache.size > 500) {
            const firstKey = imageBufferCache.keys().next().value;
            if (firstKey) imageBufferCache.delete(firstKey);
        }
        imageBufferCache.set(targetUrl, { buffer, contentType });

        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        res.setHeader('Access-Control-Allow-Origin', '*');
        res.send(buffer);
    } catch (err) {
        console.error('Image proxy error:', err.message);
        res.status(502).send('Failed to proxy image.');
    }
});

// @route   POST /api/papers
// @desc    Save a paper (stores Supabase question IDs and paper pattern)
// @access  Teacher / Admin
router.post('/', [auth, checkRole(['admin', 'teacher'])], async (req, res) => {
    try {
        const { examId, silent, ...rest } = req.body;
        const examType = req.body.examType || req.body.exam_type || (req.body.title && /CET|KCET/i.test(req.body.title) ? 'CET' : (req.body.title && /NEET/i.test(req.body.title) ? 'NEET' : 'CUSTOM'));
        const paperData = {
            ...rest,
            examType,
            exam_type: examType,
            subject: req.body.subject || (req.user.role === 'admin' ? 'Physics' : req.user.subject),
            teacherId: req.user.id,
            examId: examId || null
        };

        const paper = await storage.savePaper(paperData);

        // A paper joins a commissioned exam ONLY when it was created from that exam's subject block (examId). It is never attached
        // because its title happens to contain the exam's name: papers must not end up inside an exam by themselves.
        let exam = null;
        if (examId) {
            exam = await storage.getExamById(examId);
        }

        if (exam) {
            const subName = (paper.subject || '').toLowerCase().trim();
            const assignment = (exam.subjectAssignments || []).find(sa => {
                const saSub = (sa && sa.subject ? sa.subject : "").toLowerCase().trim();
                return saSub === subName ||
                       (subName.includes('math') && saSub.includes('math')) ||
                       (subName.includes('bio') && saSub.includes('bio')) ||
                       (subName.includes('physic') && saSub.includes('physic')) ||
                       (subName.includes('chem') && saSub.includes('chem'));
            });

            if (assignment) {
                assignment.submittedPaperId = paper._id;
                assignment.teacherId = req.user.id;
                assignment.teacherName = req.user.name || assignment.teacherName;
                assignment.teacherEmail = req.user.email || assignment.teacherEmail;
                const qCount = Array.isArray(paper.questions) ? paper.questions.length : 0;
                assignment.status = qCount >= (assignment.targetQuestions || 60) ? 'Completed' : 'In Progress';
                await storage.updateExam(exam._id || exam.id, { subjectAssignments: exam.subjectAssignments });
            }
        }

        // Record question usage & notify admin
        await handlePaperFinalization(paper, req.user, exam, { notify: !req.body.silent });

        res.json(paper);
    } catch (err) {
        console.error('Save paper error:', err.message);
        res.status(500).json({ msg: 'Server error saving paper. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   GET /api/papers/admin/all
// @desc    Get all papers with resolved Supabase questions (Admin)
// @access  Admin
router.get('/admin/all', [auth, checkRole(['admin'])], async (req, res) => {
    try {
        const papers = await storage.getPapers();
        // ?light=true: the admin home needs titles and question counts, not every question of every paper. Older papers that
        // keep their questions only in questionObjects still report them (as ids), so their counts stay right.
        if (req.query.light === 'true') {
            return res.json(papers.map(p => {
                const ids = Array.isArray(p.questions) && p.questions.length ? p.questions
                    : (Array.isArray(p.questionObjects) ? p.questionObjects.map(q => (q && typeof q === 'object' ? String(q._id || q.id || '') : String(q))) : []);
                return { ...p, questions: ids, questionObjects: undefined };
            }));
        }
        res.json(await populateManyPapers(papers));
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server Error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   PUT /api/papers/admin/:id/status
// @desc    Update paper status (Admin)
// @access  Admin
router.put('/admin/:id/status', [auth, checkRole(['admin'])], async (req, res) => {
    try {
        const { status } = req.body;
        if (!['Pending Approval', 'Approved', 'Rejected'].includes(status)) {
            return res.status(400).json({ msg: 'Invalid status' });
        }

        const paper = await storage.updatePaper(req.params.id, { status });
        if (!paper) return res.status(404).json({ msg: 'Paper not found' });
        res.json(paper);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server Error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   GET /api/papers
// @desc    Get all papers of a teacher (or all if admin) with resolved Supabase questions
// @access  Teacher, Admin
router.get('/', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const teacherId = req.user.role === 'admin' ? null : req.user.id;
        const papers = await storage.getPapers(teacherId);
        // ?light=true: the list screens only need titles, counts and progress, not every question of every paper
        if (req.query.light === 'true') return res.json(papers.map(p => ({ ...p, questionObjects: undefined })));
        res.json(await populateManyPapers(papers));
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server Error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   GET /api/papers/:id
// @desc    Get a single paper with populated Supabase questions
// @access  Teacher, Admin
router.get('/:id', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const paper = await loadPaperFor(req, res);
        if (!paper) return;
        if (req.query.light === 'true') return res.json(paper);

        const populated = await populatePaperQuestions(paper);
        res.json(populated);
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server Error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   PUT /api/papers/:id
// @desc    Update an existing paper by ID
// @access  Teacher, Admin
router.put('/:id', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const paper = await loadPaperFor(req, res);
        if (!paper) return;

        const updateData = { ...req.body };
        delete updateData.silent;
        // The P/Q/R/S seed is fixed when the paper is first saved; an update can never replace or drop it.
        const keepSeed = paper.metadata && paper.metadata.pqrsSeed;
        if (keepSeed) updateData.metadata = { ...(updateData.metadata || paper.metadata || {}), pqrsSeed: keepSeed };
        // Ownership and linkage are never taken from the request body.
        delete updateData.teacherId; delete updateData.teacher_id; delete updateData.created_by; delete updateData.author_id;
        const updated = await storage.updatePaper(req.params.id, updateData);

        // Sync with parent OnlineExam if linked
        const effectiveExamId = updated.examId || updated.exam_id;
        if (effectiveExamId) {
            const exam = await storage.getExamById(effectiveExamId);
            if (exam && Array.isArray(exam.subjectAssignments)) {
                const subName = (updated.subject || '').toLowerCase().trim();
                const assignment = exam.subjectAssignments.find(sa => {
                    const saSub = (sa.subject || '').toLowerCase().trim();
                    return saSub === subName ||
                           (subName.includes('math') && saSub.includes('math')) ||
                           (subName.includes('bio') && saSub.includes('bio')) ||
                           (subName.includes('physic') && saSub.includes('physic')) ||
                           (subName.includes('chem') && saSub.includes('chem'));
                });
                if (assignment) {
                    assignment.submittedPaperId = updated._id;
                    const qCount = Array.isArray(updated.questions) ? updated.questions.length : 0;
                    assignment.status = qCount >= (assignment.targetQuestions || 60) ? 'Completed' : (qCount > 0 ? 'In Progress' : 'Not Started');
                    await storage.updateExam(exam._id || exam.id, { subjectAssignments: exam.subjectAssignments });
                }
            }
        }

        // Record question usage & notify admin (the simple paper flow saves often and sends silent: true)
        await handlePaperFinalization(updated, req.user, null, { notify: !req.body.silent });

        // the simple flow does not use the reply: skip loading every question again (it made each save slow)
        if (req.body.silent) return res.json(updated);
        const populated = await populatePaperQuestions(updated);
        res.json(populated);
    } catch (err) {
        console.error('Update paper error:', err.message);
        res.status(500).json({ msg: 'Server error updating paper. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   PATCH /api/papers/:id/section
// @desc    Non-destructively update a single subject section in a multi-teacher draft
// @access  Teacher, Admin
router.patch('/:id/section', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const { subject, questions, questionObjects, status, paperStatus } = req.body;
        if (!subject) {
            return res.status(400).json({ msg: 'Subject name is required to update section.' });
        }

        const paper = await loadPaperFor(req, res);
        if (!paper) return;

        const updated = await storage.updatePaperSection(req.params.id, subject, {
            questions,
            questionObjects,
            status: status || (questions && questions.length > 0 ? 'SAVED' : 'IN_PROGRESS'),
            paperStatus: paperStatus || 'DRAFT'
        });

        const populated = await populatePaperQuestions(updated);
        res.json(populated);
    } catch (err) {
        console.error('Update paper section error:', err.message);
        res.status(500).json({ msg: 'Server error updating section. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   POST /api/papers/export-word
// @desc    Export active/unsaved paper object directly to Word (.docx)
// @access  Teacher, Admin
router.post('/export-word', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const paper = req.body || {};
        if (!paper.exam_type && paper.examType) paper.exam_type = paper.examType;
        if (!paper.examType && paper.exam_type) paper.examType = paper.exam_type;
        const { generatePaperDoc } = require('../services/wordExport');
        const buffer = await generatePaperDoc(paper);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', contentDisposition(paper.title, 'docx', 'Question_Paper'));
        res.send(buffer);
    } catch (err) {
        console.error('Direct Word export error:', err.message);
        res.status(500).json({ msg: 'Server error exporting paper to Word. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   GET /api/papers/:id/export-word
// @desc    Export paper to Word (.docx)
// @access  Teacher, Admin
router.get('/:id/export-word', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const paper = await loadPaperFor(req, res);
        if (!paper) return;

        const populatedPaper = await populatePaperQuestions(paper);

        let template = null;
        if (paper.templateId) {
            const templates = await storage.getTemplates();
            template = templates.find(t => String(t._id || t.id) === String(paper.templateId));
        }

        const { generatePaperDoc } = require('../services/wordExport');
        const buffer = await generatePaperDoc(populatedPaper, template);

        res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
        res.setHeader('Content-Disposition', contentDisposition(paper.title, 'docx', 'Question_Paper'));
        res.send(buffer);
    } catch (err) {
        console.error('Word export error:', err.message);
        res.status(500).json({ msg: 'Server error exporting paper to Word. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   GET /api/papers/:id/export-pdf
// @desc    Export paper to crisp vector PDF with server pre-rendered KaTeX math
// @access  Teacher, Admin
router.get('/:id/export-pdf', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const paper = await loadPaperFor(req, res);
        if (!paper) return;

        const populatedPaper = await populatePaperQuestions(paper);
        const { generatePaperPdf } = require('../services/pdfPaperExport');
        const buffer = await generatePaperPdf(populatedPaper);

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', contentDisposition(paper.title, 'pdf', 'Question_Paper'));
        res.send(buffer);
    } catch (err) {
        console.error('PDF export error:', err.message);
        res.status(500).json({ msg: 'Server error exporting paper to PDF. Please try again; if it keeps happening, tell the administrator.' });
    }
});

// @route   DELETE /api/papers/:id
// @desc    Delete a paper
// @access  Teacher, Admin
router.delete('/:id', [auth, checkRole(['teacher', 'admin'])], async (req, res) => {
    try {
        const paper = await loadPaperFor(req, res, { forDelete: true });
        if (!paper) return;
        await storage.deletePaper(req.params.id);
        res.json({ msg: 'Paper removed' });
    } catch (err) {
        console.error(err.message);
        res.status(500).json({ msg: 'Server Error. Please try again; if it keeps happening, tell the administrator.' });
    }
});

module.exports = router;
