const mongoose = require("mongoose");

const courseRequestSchema = new mongoose.Schema(
  {
    type: { type: String, enum: ["extension", "conversion"], required: true },
    studentId: { type: mongoose.Schema.Types.ObjectId, ref: "Student", required: true },
    newCourseId: { type: mongoose.Schema.Types.ObjectId, ref: "Course", required: true },
    body: { type: Object, required: true }, // what the faculty submitted, replayed on approval
    status: { type: String, enum: ["pending", "processing", "approved", "rejected"], default: "pending" },
    requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    requestedByName: String,
    reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    reviewedAt: Date,
  },
  { timestamps: true }
);

module.exports = mongoose.model("CourseRequest", courseRequestSchema);