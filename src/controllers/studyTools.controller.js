const catchAsync = require('../utils/catchAsync');
const ApiResponse = require('../utils/ApiResponse');
const studyToolsService = require('../services/studyTools.service');

// Everything here is student-only and scoped to req.user._id / req.libraryId (see routes/private/studyTools.routes.js);
// a student can never see or touch another student's notes or habits.

const listNotes = catchAsync(async (req, res) => {
    const notes = await studyToolsService.listNotes(req.user._id, req.libraryId);
    ApiResponse.ok(res, notes);
});

const createNote = catchAsync(async (req, res) => {
    const note = await studyToolsService.createNote(req.user._id, req.libraryId, req.body);
    ApiResponse.created(res, note, 'Note created');
});

const updateNote = catchAsync(async (req, res) => {
    const note = await studyToolsService.updateNote(req.params.id, req.user._id, req.libraryId, req.body);
    ApiResponse.ok(res, note, 'Note updated');
});

const deleteNote = catchAsync(async (req, res) => {
    await studyToolsService.deleteNote(req.params.id, req.user._id, req.libraryId);
    ApiResponse.ok(res, null, 'Note deleted');
});

const listHabits = catchAsync(async (req, res) => {
    const habits = await studyToolsService.listHabits(req.user._id, req.libraryId);
    ApiResponse.ok(res, habits);
});

const createHabit = catchAsync(async (req, res) => {
    const habit = await studyToolsService.createHabit(req.user._id, req.libraryId, req.body);
    ApiResponse.created(res, habit, 'Habit created');
});

const renameHabit = catchAsync(async (req, res) => {
    const habit = await studyToolsService.renameHabit(req.params.id, req.user._id, req.libraryId, req.body);
    ApiResponse.ok(res, habit, 'Habit updated');
});

const deleteHabit = catchAsync(async (req, res) => {
    await studyToolsService.deleteHabit(req.params.id, req.user._id, req.libraryId);
    ApiResponse.ok(res, null, 'Habit removed');
});

const setHabitToday = catchAsync(async (req, res) => {
    const result = await studyToolsService.setHabitToday(req.params.id, req.user._id, req.libraryId, req.body.done !== false);
    ApiResponse.ok(res, result, result.doneToday ? 'Marked done for today' : 'Unmarked for today');
});

// ─── Focus timer ──────────────────────────────────────────────────────────────
const focusStats = catchAsync(async (req, res) => {
    const stats = await studyToolsService.focusStats(req.user._id, req.libraryId, (req.query && req.query.days) || 14);
    ApiResponse.ok(res, stats);
});

const logFocusSession = catchAsync(async (req, res) => {
    const session = await studyToolsService.logFocusSession(req.user._id, req.libraryId, req.body);
    ApiResponse.created(res, session, 'Focus session saved');
});

const listFocusSessions = catchAsync(async (req, res) => {
    const sessions = await studyToolsService.listFocusSessions(req.user._id, req.libraryId, (req.query && req.query.limit) || 30);
    ApiResponse.ok(res, sessions);
});

const deleteFocusSession = catchAsync(async (req, res) => {
    await studyToolsService.deleteFocusSession(req.params.id, req.user._id, req.libraryId);
    ApiResponse.ok(res, null, 'Focus session removed');
});

const importFocusDays = catchAsync(async (req, res) => {
    const result = await studyToolsService.importFocusDays(req.user._id, req.libraryId, req.body.days);
    ApiResponse.ok(res, result, 'Focus history saved to your account');
});

// ─── Exam countdown ───────────────────────────────────────────────────────────
const listExams = catchAsync(async (req, res) => {
    ApiResponse.ok(res, await studyToolsService.listExams(req.user._id, req.libraryId));
});

const createExam = catchAsync(async (req, res) => {
    const exam = await studyToolsService.createExam(req.user._id, req.libraryId, req.body);
    ApiResponse.created(res, exam, 'Exam added');
});

const updateExam = catchAsync(async (req, res) => {
    const exam = await studyToolsService.updateExam(req.params.id, req.user._id, req.libraryId, req.body);
    ApiResponse.ok(res, exam, 'Exam updated');
});

const deleteExam = catchAsync(async (req, res) => {
    await studyToolsService.deleteExam(req.params.id, req.user._id, req.libraryId);
    ApiResponse.ok(res, null, 'Exam deleted');
});

const importExams = catchAsync(async (req, res) => {
    const result = await studyToolsService.importExams(req.user._id, req.libraryId, req.body.exams);
    ApiResponse.ok(res, result, 'Exams saved to your account');
});

module.exports = {
    listNotes, createNote, updateNote, deleteNote, listHabits, createHabit, renameHabit, deleteHabit, setHabitToday,
    focusStats, logFocusSession, listFocusSessions, deleteFocusSession, importFocusDays,
    listExams, createExam, updateExam, deleteExam, importExams
};
