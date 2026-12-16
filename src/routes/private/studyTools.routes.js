const express = require('express');
const studyToolsController = require('../../controllers/studyTools.controller');
const validate = require('../../middlewares/validate.middleware');
const { requireStudent } = require('../../middlewares/access.middleware');
const { studyToolsValidation: v } = require('../../validations');

const router = express.Router();

// Entirely student-only: a student's own notes and habits, never visible to staff or the library owner.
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

module.exports = router;
