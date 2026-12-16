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

module.exports = { listNotes, createNote, updateNote, deleteNote, listHabits, createHabit, renameHabit, deleteHabit, setHabitToday };
