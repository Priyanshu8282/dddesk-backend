const mongoose = require('mongoose');

/** An exam date a student counts down to (Study Tools module). Private to the student; never shown to staff or the owner. */
const studentExamSchema = new mongoose.Schema({
    libraryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Library', required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Student', required: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    // IST calendar day 'YYYY-MM-DD' (an exam is a day, not a moment), so it sorts as text and never shifts with time zones
    date: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
    subject: { type: String, trim: true, default: '', maxlength: 60 },
    notes: { type: String, trim: true, default: '', maxlength: 500 },
    // set by the app (its old on-device id, or a fresh one) so a retried create never makes a duplicate
    clientId: { type: String, trim: true, maxlength: 64 }
}, { timestamps: true });

studentExamSchema.index({ studentId: 1, libraryId: 1, date: 1 });
studentExamSchema.index({ studentId: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });

module.exports = mongoose.model('StudentExam', studentExamSchema);
