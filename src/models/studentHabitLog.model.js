const mongoose = require('mongoose');

/** One tick (or explicit miss) of a habit on one IST calendar day. `date` is always IST midnight, so there is exactly one row per habit per day. */
const studentHabitLogSchema = new mongoose.Schema({
    habitId: { type: mongoose.Schema.Types.ObjectId, ref: 'StudentHabit', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true },
    date: { type: Date, required: true },
    done: { type: Boolean, default: true }
}, { timestamps: true });

studentHabitLogSchema.index({ habitId: 1, date: 1 }, { unique: true });
studentHabitLogSchema.index({ studentId: 1, date: -1 });

module.exports = mongoose.model('StudentHabitLog', studentHabitLogSchema);
