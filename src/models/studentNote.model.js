const mongoose = require('mongoose');

/** A student's own private note (Study Tools module). Never shown to staff or the library owner. */
const studentNoteSchema = new mongoose.Schema({
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true, index: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true, index: true },
    title: { type: String, trim: true, default: '', maxlength: 120 },
    body: { type: String, trim: true, default: '', maxlength: 10000 },
    pinned: { type: Boolean, default: false }
}, { timestamps: true });

studentNoteSchema.index({ studentId: 1, pinned: -1, updatedAt: -1 });

module.exports = mongoose.model('StudentNote', studentNoteSchema);
