const express = require('express');
const studyToolsController = require('../../controllers/studyTools.controller');
const validate = require('../../middlewares/validate.middleware');
const { requireStudent } = require('../../middlewares/access.middleware');
const { studyToolsValidation: v } = require('../../validations');

const router = express.Router();

// Entirely student-only: a student's own notes, habits, focus sessions and exam dates, never visible to staff or the library owner.
router.use(requireStudent);

router.get('/notes', studyToolsController.listNotes);
router.post('/notes', validate(v.createNote), studyToolsController.createNote);
router.put('/notes/:id', validate(v.updateNote), studyToolsController.updateNote);
router.delete('/notes/:id', validate(v.idParam), studyToolsController.deleteNote);

router.get('/habits', studyToolsController.listHabits);
router.post('/habits', validate(v.createHabit), studyToolsController.createHabit);
router.put('/habits/:id', validate(v.renameHabit), studyToolsController.renameHabit);
router.delete('/habits/:id', validate(v.idParam), studyToolsController.deleteHabit);
router.post('/habits/:id/today', validate(v.setHabitToday), studyToolsController.setHabitToday);

// focus timer: per-day stats (today, 7 days, streak), finished sessions, and the one-time upload of the old on-device log
router.get('/focus', validate(v.focusStats), studyToolsController.focusStats);
router.get('/focus/sessions', validate(v.listFocusSessions), studyToolsController.listFocusSessions);
router.post('/focus/sessions', validate(v.logFocusSession), studyToolsController.logFocusSession);
router.delete('/focus/sessions/:id', validate(v.idParam), studyToolsController.deleteFocusSession);
router.post('/focus/import', validate(v.importFocusDays), studyToolsController.importFocusDays);

// exam countdown (import = the one-time upload of exams the app kept on the phone before they synced)
router.get('/exams', studyToolsController.listExams);
router.post('/exams', validate(v.createExam), studyToolsController.createExam);
router.post('/exams/import', validate(v.importExams), studyToolsController.importExams);
router.put('/exams/:id', validate(v.updateExam), studyToolsController.updateExam);
router.delete('/exams/:id', validate(v.idParam), studyToolsController.deleteExam);

module.exports = router;
