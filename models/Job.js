import mongoose from 'mongoose';

const JobSchema = new mongoose.Schema({
  title: { type: String, required: true, trim: true },
  company: { type: String, trim: true, default: '' },
  location: { type: String, trim: true, default: 'Remote' },
  jobType: {
    type: String,
    enum: ['Full-time', 'Part-time', 'Internship', 'Contract', 'Remote'],
    default: 'Full-time',
  },
  salary: { type: String, trim: true, default: '' },
  experienceLevel: { type: String, trim: true, default: '' },
  description: { type: String, required: true },
  requiredSkills: [{ type: String, trim: true }],
  applicationLink: { type: String, trim: true, default: '' },
  contactEmail: { type: String, trim: true, default: '' },
  status: {
    type: String,
    enum: ['open', 'paused', 'closed'],
    default: 'open',
  },
  postedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: true });

const Job = mongoose.model('Job', JobSchema);
export default Job;
