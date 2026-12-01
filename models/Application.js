import mongoose from 'mongoose';

const ApplicationSchema = new mongoose.Schema({
  applicant: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  job: { type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: true },
  resumeId: { type: mongoose.Schema.Types.ObjectId, ref: 'Resume', default: null },
  coverNote: { type: String, trim: true, default: '' },
  appliedAt: { type: Date, default: Date.now },
  status: {
    type: String,
    enum: ['pending', 'reviewed', 'shortlisted', 'interviewing', 'accepted', 'rejected'],
    default: 'pending',
  },
  recruiterNotes: { type: String, trim: true, default: '' },
  interviewDetails: {
    date: { type: String, default: '' },
    time: { type: String, default: '' },
    mode: { type: String, default: 'Video Call' },
    meetingLink: { type: String, default: '' },
    location: { type: String, default: '' },
    notes: { type: String, default: '' },
  },
  statusUpdatedAt: { type: Date, default: Date.now },
}, { timestamps: true });

ApplicationSchema.index({ applicant: 1, job: 1 }, { unique: true });

const Application = mongoose.model('Application', ApplicationSchema);
export default Application;
