const mongoose = require('mongoose');

/** A daily habit a student is tracking for themselves (Study Tools module). One row per habit; ticks live in StudentHabitLog. */
const studentHabitSchema = new mongoose.Schema({
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    // lucide-react-native icon name; the app falls back to a default icon for anything it does not recognise
    icon: { type: String, trim: true, default: 'CheckCircle2', maxlength: 40 },
    archived: { type: Boolean, default: false, index: true },
    sortOrder: { type: Number, default: 0 }
}, { timestamps: true });

studentHabitSchema.index({ studentId: 1, archived: 1, sortOrder: 1 });

module.exports = mongoose.model('StudentHabit', studentHabitSchema);
