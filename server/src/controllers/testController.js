const Test = require('../models/Test');
const Question = require('../models/Question');
const Course = require('../models/Course');
const TestSession = require('../models/TestSession');
const Student = require('../models/Student');
const TestSubmission = require('../models/TestSubmission');


// Collapse duplicate questions down to ONE representative each. Duplicates arise from
// "Import to course" copying the same question verbatim into another course — same
// topic + same text should never be counted or drawn twice, even though they're
// separate documents with separate _ids across courses.
function dedupeQuestionsByText(questions) {
  const seen = new Map(); // "topic|normalized text" -> representative question doc
  questions.forEach(q => {
    const key = `${q.topic}|${(q.questionText || '').trim().toLowerCase()}`;
    if (!seen.has(key)) seen.set(key, q);
  });
  return [...seen.values()];
}

// Deterministic seeded shuffle (same student + same test = same order every load).
// Pulled out of startTest so it can be reused for per-topic sub-shuffles too.
function seededShuffle(arr, seedVal) {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor((seedVal % (i + 1)) + i) % copy.length;
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

// ── Schedule-driven status ──
// scheduledDate + startTime/endTime are treated as IST (server may run in UTC on Render).
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

function computeTestStatus(test) {
  // Manual states stay as they are
  if (test.status === 'draft' || test.status === 'cancelled' || test.status === 'completed') {
    return test.status;
  }
  // Shift into IST first so the calendar day is right whether the date was
  // saved as UTC midnight or IST midnight
  const day = new Date(new Date(test.scheduledDate).getTime() + IST_OFFSET_MS)
    .toISOString().slice(0, 10);
  const start = new Date(`${day}T${test.startTime || '00:00'}:00+05:30`);
  const end = new Date(`${day}T${test.endTime || '23:59'}:00+05:30`);
  const now = new Date();

  if (now < start) return 'scheduled';
  if (now <= end) return 'active';
  return 'completed';
}

// Flip stale statuses in the DB (only touches scheduled/active tests)
async function syncTestStatuses() {
  const pending = await Test.find({ status: { $in: ['scheduled', 'active'] } })
    .select('status scheduledDate startTime endTime');
  await Promise.all(pending.map(async (t) => {
    const live = computeTestStatus(t);
    if (live !== t.status) {
      await Test.updateOne({ _id: t._id }, { $set: { status: live } });
    }
  }));
}

/// @desc    Create a new test (AUTO-GENERATES question pool immediately)
// @route   POST /api/exam/tests
// @access  Private (Admin/Faculty)
exports.createTest = async (req, res) => {
  try {
    const {
      examMode,          // 'semester' | 'regular'
      testName,
      description,
      courseId,          // semester mode
      selectedSemesters, // semester mode
      selectedTopics,    // both modes
      facultyId,         // regular mode
      batchId, 
      selectedCourseIds,          // both modes (required for regular, optional for semester)
      selectedStudentIds, // regular mode — explicit final list of eligible students from picker step
      topicSelections,   // regular mode — [{ topic, subtopics: null | [names] }] for subtopic-level filtering
      totalQuestionsInPool,
      questionsPerStudent,
      topicQuestionCounts, // optional — { [topicName]: number }, only when 2+ topics selected
      duration,
      maxMarks,
      scheduledDate,
      startTime,
      endTime,
      shuffleQuestions,
      shuffleOptions,
      allowMultipleAttempts
    } = req.body;

    const mode = examMode === 'regular' ? 'regular' : 'semester';
    // batchId(s) can arrive as a single string (legacy) or an array (new multi-batch UI)
    const rawBatchIds = req.body.batchIds || (batchId ? [batchId] : []);
    const cleanBatchIds = Array.isArray(rawBatchIds)
      ? rawBatchIds.filter(b => b && b.trim() !== "")
      : [];

    // Base required fields for both modes
    const baseRequired = ['testName', 'selectedTopics', 'totalQuestionsInPool', 'questionsPerStudent', 'duration', 'scheduledDate'];
    const missingBase = baseRequired.filter(f => !req.body[f] || (Array.isArray(req.body[f]) && req.body[f].length === 0));
    if (missingBase.length > 0) {
      return res.status(400).json({
        success: false,
        message: `Missing required fields: ${missingBase.join(', ')}`
      });
    }

        let matchingQuestions, courseIdForTest = null, courseNameForTest = "", relevantCourseIds = [], facultyIdForTest = null, teacherBatchIdForTest = null, cleanEligibleStudentIds = [];

    if (mode === 'semester') {
      if (!courseId || !selectedSemesters || selectedSemesters.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Course and semesters are required for Semester exams"
        });
      }

      const course = await Course.findById(courseId);
      if (!course) {
        return res.status(404).json({ success: false, message: "Course not found" });
      }

      const rawMatching = await Question.find({
        courseId,
        semester: { $in: selectedSemesters },
        topic: { $in: selectedTopics },
        isActive: true
      }).select('_id topic questionText');
      matchingQuestions = dedupeQuestionsByText(rawMatching);

      courseIdForTest = courseId;
      courseNameForTest = course.courseFullName;
      relevantCourseIds = [courseId];

    } else {
      // REGULAR mode
      if (!facultyId || cleanBatchIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Faculty and at least one batch are required for Regular exams"
        });
      }
      if (!selectedCourseIds || selectedCourseIds.length === 0) {
        return res.status(400).json({
          success: false,
          message: "Please select at least one course for Regular exam"
        });
      }

      let context;
      try {
        context = await resolveRegularExamContextMulti(facultyId, cleanBatchIds, selectedCourseIds);
      } catch (e) {
        return res.status(e.status || 400).json({ success: false, message: e.message });
      }

            if (selectedStudentIds && selectedStudentIds.length > 0) {
        const { courseGroupMap } = await getRegularBatchCourseGroupsMulti(facultyId, cleanBatchIds);
        const validIds = new Set();
        Object.entries(courseGroupMap).forEach(([cid, pairSet]) => {
          if (!selectedCourseIds.includes(cid)) return;
          [...pairSet].forEach(p => validIds.add(p.split('|')[0]));
        });
        cleanEligibleStudentIds = selectedStudentIds.filter(id => validIds.has(id));

        if (cleanEligibleStudentIds.length === 0) {
          return res.status(400).json({ success: false, message: "No valid students selected for this exam" });
        }
      }

      const orConditions = (topicSelections && topicSelections.length > 0)
        ? topicSelections.map(sel =>
            (!sel.subtopics || sel.subtopics.length === 0)
              ? { topic: sel.topic }
              : { topic: sel.topic, subtopic: { $in: sel.subtopics } }
          )
        : selectedTopics.map(t => ({ topic: t }));

      const rawMatching = await Question.find({
        courseId: { $in: context.courseIds },
        $or: orConditions,
        isActive: true
      }).select('_id topic questionText');
      matchingQuestions = dedupeQuestionsByText(rawMatching);

      courseNameForTest = context.courses.map(c => c.name).join(' + ');
      relevantCourseIds = context.courseIds;
      facultyIdForTest = facultyId;
      teacherBatchIdForTest = context.teacherBatches[0]?._id || null; // legacy single field
    }

    if (matchingQuestions.length < totalQuestionsInPool) {
      return res.status(400).json({
        success: false,
        message: `Only ${matchingQuestions.length} unique questions found for selected topics. Need ${totalQuestionsInPool}. Add more questions or lower the pool size.`,
        available: matchingQuestions.length,
        required: totalQuestionsInPool
      });
    }

    // Validate per-topic quota, if the admin set one (2+ topics selected)
    if (topicQuestionCounts && Object.keys(topicQuestionCounts).length > 0) {
      const requestedTotal = Object.values(topicQuestionCounts).reduce((a, b) => a + Number(b || 0), 0);
      if (requestedTotal !== Number(questionsPerStudent)) {
        return res.status(400).json({
          success: false,
          message: `Per-topic question counts add up to ${requestedTotal}, but Questions Per Student is ${questionsPerStudent}. They must match.`
        });
      }

      const availableByTopic = {};
      matchingQuestions.forEach(q => {
        availableByTopic[q.topic] = (availableByTopic[q.topic] || 0) + 1;
      });

      for (const [topic, needed] of Object.entries(topicQuestionCounts)) {
        const have = availableByTopic[topic] || 0;
        if (have < needed) {
          return res.status(400).json({
            success: false,
            message: `Only ${have} unique question(s) available for topic "${topic}", but ${needed} were requested per student.`
          });
        }
      }
    }

    const shuffled = [...matchingQuestions];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    const questionIds = shuffled.slice(0, totalQuestionsInPool).map(q => q._id);

    const test = await Test.create({
      examMode: mode,
      testName,
      description,
      courseId: courseIdForTest,
      courseName: courseNameForTest,
      facultyId: facultyIdForTest,
      teacherBatchId: teacherBatchIdForTest, // legacy — first batch only
      teacherBatchIds: mode === 'regular'
        ? (await (async () => {
            const TeacherBatch = require('../models/TeacherBatch');
            const tbs = await TeacherBatch.find({ batch: { $in: cleanBatchIds } }).select('_id').lean();
            return tbs.map(tb => tb._id);
          })())
        : [],
      relevantCourseIds,
      selectedSemesters: mode === 'semester' ? selectedSemesters : [],
      selectedTopics,
      totalQuestionsInPool,
      questionsPerStudent,
      duration,
      maxMarks: maxMarks || 100,
      scheduledDate,
      startTime: startTime || "00:00",
      endTime: endTime || "23:59",
      shuffleQuestions: shuffleQuestions !== false,
      shuffleOptions: shuffleOptions !== false,
      allowMultipleAttempts: allowMultipleAttempts || false,
      batchId: cleanBatchIds[0] || null, // legacy — first batch only
      batchIds: cleanBatchIds,
      eligibleStudentIds: mode === 'regular' ? cleanEligibleStudentIds : [],
      createdBy: req.user.id,
      createdByName: req.user.name,
      questionPool: questionIds,
      questionPoolCount: questionIds.length,
      topicQuestionCounts: topicQuestionCounts || {},
      status: computeTestStatus({ status: 'scheduled', scheduledDate, startTime: startTime || '00:00', endTime: endTime || '23:59' })
    });

    await Question.updateMany(
      { _id: { $in: questionIds } },
      { $inc: { timesUsed: 1 } }
    );

    res.status(201).json({
      success: true,
      message: `Test created successfully with ${questionIds.length} questions in the pool.`,
      data: test
    });

  } catch (error) {
    console.error("Create test error:", error);

    if (error.name === 'ValidationError') {
      return res.status(400).json({
        success: false,
        message: "Validation error",
        errors: Object.keys(error.errors).map(key => ({
          field: key,
          message: error.errors[key].message
        }))
      });
    }

    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};
// @desc    Generate question pool for a test
// @route   POST /api/exam/tests/:id/generate-pool
// @access  Private (Admin/Faculty)
exports.generateQuestionPool = async (req, res) => {
  try {
    const test = await Test.findById(req.params.id);
    
    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found"
      });
    }

    // Find questions matching selected criteria
    const query = {
      courseId: test.courseId,
      semester: { $in: test.selectedSemesters },
      topic: { $in: test.selectedTopics },
      isActive: true
    };

    // Get all matching questions
    const matchingQuestions = await Question.find(query).select('_id');
    
    if (matchingQuestions.length < test.totalQuestionsInPool) {
      return res.status(400).json({
        success: false,
        message: `Only ${matchingQuestions.length} questions found for selected criteria. Need ${test.totalQuestionsInPool}.`,
        available: matchingQuestions.length,
        required: test.totalQuestionsInPool
      });
    }

    // Randomly select questions for the pool
    const shuffled = [...matchingQuestions];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }

    const selectedQuestions = shuffled.slice(0, test.totalQuestionsInPool);
    const questionIds = selectedQuestions.map(q => q._id);

    // Update test with question pool
    test.questionPool = questionIds;
    test.questionPoolCount = questionIds.length;
    test.status = 'scheduled'; // Ready for scheduling
    await test.save();

    // Update usage count for questions
    await Question.updateMany(
      { _id: { $in: questionIds } },
      { $inc: { timesUsed: 1 } }
    );

    res.json({
      success: true,
      message: `Question pool generated with ${questionIds.length} questions`,
      data: {
        testId: test._id,
        poolSize: questionIds.length,
        questionsPerStudent: test.questionsPerStudent
      }
    });

  } catch (error) {
    console.error("Generate question pool error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Get all tests
// @route   GET /api/exam/tests
// @access  Private (Admin/Faculty)
exports.getTests = async (req, res) => {
  try {
    await syncTestStatuses();
    const { 
      page = 1, 
      limit = 10, 
      search = "", 
      status, 
      courseId 
    } = req.query;

    // Build filter
    // Build filter
    const filter = { isArchived: { $ne: true } };

    if (search) {
      filter.testName = { $regex: search, $options: 'i' };
    }

    if (status) filter.status = status;
    if (courseId) filter.courseId = courseId;

    // Execute query
    const tests = await Test.find(filter)
      .populate('courseId', 'courseFullName courseCode')
      .populate('batchId', 'batchName')
      .populate('createdBy', 'name fullName role')
      .sort({ scheduledDate: -1 })
      .limit(limit * 1)
      .skip((page - 1) * limit);

    const total = await Test.countDocuments(filter);

    res.json({
      success: true,
      count: tests.length,
      total,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
      data: tests
    });

  } catch (error) {
    console.error("Get tests error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Get test by ID
// @route   GET /api/exam/tests/:id
// @access  Private (Admin/Faculty)
exports.getTest = async (req, res) => {
  try {
    const test = await Test.findById(req.params.id)
  .populate('courseId', 'courseFullName courseCode')
  .populate('batchId', 'batchName displayName')
  .populate('facultyId', 'facultyName facultyNo')
  .populate('questionPool', 'questionText questionType options correctAnswer marks difficulty');

    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found"
      });
    }

    // Get available questions count for the selected criteria
    const availableQuestions = await Question.countDocuments({
      courseId: test.courseId,
      semester: { $in: test.selectedSemesters },
      topic: { $in: test.selectedTopics },
      isActive: true
    });

    res.json({
      success: true,
      data: {
        ...test.toObject(),
        availableQuestions,
        canGeneratePool: availableQuestions >= test.totalQuestionsInPool
      }
    });

  } catch (error) {
    console.error("Get test error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Update test
// @route   PUT /api/exam/tests/:id
// @access  Private (Admin/Faculty)
exports.updateTest = async (req, res) => {
  try {
    const test = await Test.findByIdAndUpdate(
      req.params.id,
      req.body,
      { new: true, runValidators: true }
    );

    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found"
      });
    }

    res.json({
      success: true,
      message: "Test updated successfully",
      data: test
    });

  } catch (error) {
    console.error("Update test error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Delete test
// @route   DELETE /api/exam/tests/:id
// @access  Private (Admin/Faculty)
exports.deleteTest = async (req, res) => {
  try {
    const test = await Test.findById(req.params.id);

    if (!test) {
      return res.status(404).json({
        success: false,
        message: "Test not found"
      });
    }

    // Soft delete: hide from the admin Manage Tests grid only.
    // The Test document itself is preserved so results, eligibility reports,
    // and student-side history (marksheet/results) keep working normally.
    test.isArchived = true;
    test.archivedAt = new Date();
    await test.save();

    res.json({
      success: true,
      message: "Test removed from Manage Tests"
    });

  } catch (error) {
    console.error("Delete test error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

function stringToNumericSeed(str) {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

// @desc    Start a test for student
// @route   POST /api/exam/tests/:id/start
// @access  Private (Student)
exports.startTest = async (req, res) => {
  try {
    const Student = require('../models/Student');

    // ✅ Get student from DB first
    const student = await Student.findOne({ studentId: req.user.studentId });
    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const test = await Test.findById(req.params.id);
    if (!test) {
      return res.status(404).json({ success: false, message: "Test not found" });
    }

    // Already running: hand the same paper back with saved answers
    const running = await TestSession.findOne({
      testId: test._id, studentId: student._id, status: "in_progress",
    }).sort({ createdAt: -1 });
    // Old sessions (before answer saving) may already have a submission
    const stale = running && !running.autoSubmitEnabled &&
      await TestSubmission.exists({ testId: test._id, studentId: student._id });
    if (running && !stale) {
      const ids = running.assignedQuestions.map(a => a.questionId);
      const found = await Question.find({ _id: { $in: ids } });
      const byId = new Map(found.map(q => [String(q._id), q]));
      const ordered = ids.map(id => byId.get(String(id))).filter(Boolean);
      const saved = {};
      running.assignedQuestions.forEach(a => {
        if (a.selectedAnswer) saved[a.questionId] = a.selectedAnswer;
      });
      return res.json({
        success: true,
        message: "Test resumed",
        data: {
          sessionId: running._id,
          resumed: true,
          testName: test.testName,
          duration: test.duration,
          questions: toStudentQuestions(test, ordered, stringToNumericSeed(req.user.studentId + test._id.toString())),
          answers: saved,
          timeRemaining: Math.max(0, Math.round((sessionDeadline(running, test) - Date.now()) / 1000)),
        }
      });
    }

    // Re-check against the schedule so students can't start early/late
    // even if the DB status hasn't been synced yet
    const liveStatus = computeTestStatus(test);
    if (liveStatus !== test.status) {
      test.status = liveStatus;
      await Test.updateOne({ _id: test._id }, { $set: { status: liveStatus } });
    }

    if (test.status !== 'active') {
      return res.status(400).json({
        success: false,
        message: test.status === 'scheduled'
          ? "This test hasn't started yet"
          : "This test is not active"
      });
    }

    // Semester-mode: must be manually activated by admin
    if (test.examMode === 'semester') {
      const isActivated = (test.activatedStudentIds || []).some(
        id => id.toString() === student._id.toString()
      );
      if (!isActivated) {
        return res.status(403).json({ success: false, message: "You do not have access to this exam" });
      }
    }

    // Regular-mode eligibility: explicit list is the source of truth when present;
    // old tests (created before this feature) fall back to TeacherBatch/course derivation.
    if (test.examMode === 'regular') {
      if (test.eligibleStudentIds && test.eligibleStudentIds.length > 0) {
        const isEligible = test.eligibleStudentIds.some(id => id.toString() === student._id.toString());
        if (!isEligible) {
          return res.status(403).json({ success: false, message: "You are not eligible for this exam" });
        }
      } else {
        const testTeacherBatchIds = (test.teacherBatchIds && test.teacherBatchIds.length > 0
          ? test.teacherBatchIds
          : [test.teacherBatchId]
        ).filter(Boolean);

        if (testTeacherBatchIds.length > 0) {
          const TeacherBatch = require('../models/TeacherBatch');
          const tbs = await TeacherBatch.find({ _id: { $in: testTeacherBatchIds } }).select('assignedStudents batch').lean();

          const matchedTb = tbs.find(tb => (tb.assignedStudents || []).some(as =>
            as && as.student && as.student.toString() === student._id.toString() &&
            (as.isActive !== undefined ? as.isActive : true)
          ));

          if (!matchedTb) {
            return res.status(403).json({ success: false, message: "You are not assigned to this exam" });
          }

          if (test.relevantCourseIds && test.relevantCourseIds.length > 0) {
            const studentCourseId = exports.resolveStudentCourseIdForBatch(student, matchedTb.batch);
            const matches = studentCourseId && test.relevantCourseIds.some(cid => cid.toString() === studentCourseId);
            if (!matches) {
              return res.status(403).json({ success: false, message: "This exam is not for your course" });
            }
          }
        }
      }
    }

    

    // ✅ Use student._id (ObjectId) not studentId string
    if (!test.allowMultipleAttempts) {
      const existingSession = await TestSession.findOne({
        testId: test._id,
        studentId: student._id
      });
      if (existingSession && existingSession.status !== 'not_started') {
        return res.status(400).json({
          success: false,
          message: "You have already attempted this test"
        });
      }
    }

    const questionPool = await Question.find({ _id: { $in: test.questionPool } });
    const seed = stringToNumericSeed(req.user.studentId + test._id.toString());

    let studentQuestions;
    const hasTopicQuotas = test.topicQuestionCounts && Object.keys(test.topicQuestionCounts).length > 0;

    if (hasTopicQuotas) {
      // Pull exactly the allocated count from each topic's own slice of the pool,
      // instead of one flat random draw — guarantees the split the admin set
      // (e.g. 10 from Topic A, 10 from Topic B) instead of it landing all on one.
      const byTopic = {};
      questionPool.forEach(q => {
        if (!byTopic[q.topic]) byTopic[q.topic] = [];
        byTopic[q.topic].push(q);
      });

      studentQuestions = [];
      Object.entries(test.topicQuestionCounts).forEach(([topic, count], idx) => {
        const topicQuestions = byTopic[topic] || [];
        const topicSeed = seed + idx * 7919; // vary seed per topic so draws aren't identically ordered
        const shuffledTopicQuestions = seededShuffle(topicQuestions, topicSeed);
        studentQuestions.push(...shuffledTopicQuestions.slice(0, count));
      });

      if (test.shuffleQuestions) {
        studentQuestions = seededShuffle(studentQuestions, seed);
      }
    } else {
      const shuffledQuestions = seededShuffle(questionPool, seed);
      studentQuestions = shuffledQuestions.slice(0, test.questionsPerStudent);
    }

    // ✅ Use student._id and student fields
    const session = await TestSession.create({
      studentId: student._id,
      studentName: student.fullName,
      studentRollNo: student.studentId,
      testId: test._id,
      testName: test.testName,
      assignedQuestions: studentQuestions.map((q, index) => ({
        questionId: q._id,
        questionOrder: index + 1
      })),
      status: 'in_progress',
      autoSubmitEnabled: true,
      startTime: new Date(),
      timeRemaining: test.duration * 60,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent']
    });

    test.totalAttempts += 1;
    await test.save();

    res.json({
      success: true,
      message: "Test started successfully",
      data: {
        sessionId: session._id,
        testName: test.testName,
        duration: test.duration,
        questions: toStudentQuestions(test, studentQuestions, seed),
        timeRemaining: session.timeRemaining,
        shuffleQuestions: test.shuffleQuestions
      }
    });

  } catch (error) {
    console.error("Start test error:", error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Submit a test and save result
// @route   POST /api/tests/:id/submit
// @access  Private (Student)
// ── Exam session helpers ──────────────────────────────
const SUBMIT_GRACE_MS = 60 * 1000;
const sessionDeadline = (session, test) =>
  new Date(session.startTime).getTime() + test.duration * 60 * 1000;

function toStudentQuestions(test, questions, seed) {
  return questions.map(q => {
    let options = q.questionType === 'mcq' ? [...(q.options || [])] : undefined;
    if (options && test.shuffleOptions) {
      for (let i = options.length - 1; i > 0; i--) {
        const j = Math.floor((seed % (i + 1)) + i) % options.length;
        [options[i], options[j]] = [options[j], options[i]];
      }
    }
    return {
      _id: q._id,
      questionText: q.questionText,
      questionType: q.questionType,
      options: options && options.map(o => ({ _id: o._id, text: o.text })),
      marks: q.marks
    };
  });
}

// Saved answers, overridden by whatever the browser just sent
function mergeAnswers(session, incoming = []) {
  const sent = new Map(incoming.map(a => [String(a.questionId), a.selectedOption]));
  return session.assignedQuestions.map(a => ({
    questionId: a.questionId,
    selectedOption: sent.get(String(a.questionId)) || a.selectedAnswer || ""
  }));
}

// Claim the session first so the student and the auto-submit job can't both submit it
async function finalizeSession(session, test, student, answers, auto) {
  const claimed = await TestSession.findOneAndUpdate(
    { _id: session._id, status: "in_progress" },
    { $set: { status: "submitted", submittedAt: new Date(), endTime: new Date(), autoSubmitted: !!auto } }
  );
  if (!claimed) return null;
  try {
    const timeTaken = Math.round(
      (Math.min(Date.now(), sessionDeadline(session, test)) - new Date(session.startTime).getTime()) / 1000
    );
    return await gradeAndSave(test, student, answers, session.startTime, timeTaken);
  } catch (error) {
    await TestSession.updateOne({ _id: session._id }, { $set: { status: "in_progress" } });
    throw error;
  }
}

const optionTexts = (q) => {
  if (!q) return [];
  if (q.questionType === "truefalse") return ["True", "False"];
  return q.questionType === "mcq" ? (q.options || []).map(o => o.text) : [];
};

// Older submissions have no saved options, so read them from the question bank
async function sendReview(res, submission) {
  if (!submission) {
    return res.status(404).json({ success: false, message: "Result not found" });
  }
  const questions = await Question.find({ _id: { $in: submission.answers.map(a => a.questionId) } });
  const byId = new Map(questions.map(q => [String(q._id), q]));
  res.json({
    success: true,
    data: {
      testName: submission.testName,
      studentName: submission.studentName,
      marksObtained: submission.marksObtained,
      maxMarks: submission.maxMarks,
      answers: submission.answers.map(a => ({
        questionText: a.questionText,
        selectedOption: a.selectedOption,
        correctAnswer: a.correctAnswer,
        isCorrect: a.isCorrect,
        marksAwarded: a.marksAwarded,
        maxMarks: a.maxMarks,
        options: a.options?.length ? [...a.options] : optionTexts(byId.get(String(a.questionId))),
      })),
    },
  });
}

// @route   GET /api/exam/tests/submissions/:submissionId/review
// @access  Private (Admin/Faculty)
exports.getSubmissionReview = async (req, res) => {
  try {
    await sendReview(res, await TestSubmission.findById(req.params.submissionId));
  } catch (error) {
    console.error("Review error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// @route   GET /api/exam/tests/student/results/:submissionId/review
// @access  Private (Student): own, published results only
exports.getMyReview = async (req, res) => {
  try {
    await expirePublished();
    const student = await Student.findOne({ studentId: req.user.studentId });
    await sendReview(res, student && await TestSubmission.findOne({
      _id: req.params.submissionId, studentId: student._id, isPublished: true,
    }));
  } catch (error) {
    console.error("Review error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// @desc    Admin corrects answers; score, grade and pass/fail are recalculated
// @route   PUT /api/exam/tests/submissions/:submissionId/answers
// @access  Private (Admin)
exports.editSubmissionAnswers = async (req, res) => {
  try {
    const changes = Array.isArray(req.body.changes) ? req.body.changes : [];
    const submission = await TestSubmission.findById(req.params.submissionId);
    if (!submission) {
      return res.status(404).json({ success: false, message: "Result not found" });
    }
    if (!changes.length) {
      return res.status(400).json({ success: false, message: "Nothing to change" });
    }

    const same = (a, b) => String(a || "").trim().toLowerCase() === String(b || "").trim().toLowerCase();

    for (const change of changes) {
      const answer = submission.answers[change.index];
      if (!answer) {
        return res.status(400).json({ success: false, message: "Invalid question" });
      }
      if (typeof change.selectedOption === "string") {
        // Keep the student's own answer on record
        if (answer.originalOption === undefined) answer.originalOption = answer.selectedOption || "";
        answer.selectedOption = change.selectedOption;
        answer.isCorrect = same(change.selectedOption, answer.correctAnswer);
      } else {
        // Written answers have no options: admin decides right or wrong
        answer.isCorrect = !!change.isCorrect;
      }
      answer.marksAwarded = answer.isCorrect ? answer.maxMarks : 0;
    }

    const list = submission.answers;
    submission.correctAnswers = list.filter(a => a.isCorrect).length;
    submission.wrongAnswers = list.filter(a => !a.isCorrect && a.selectedOption).length;
    submission.skippedQuestions = list.filter(a => !a.isCorrect && !a.selectedOption).length;
    submission.attemptedQuestions = list.length - submission.skippedQuestions;
    submission.marksObtained = list.reduce((sum, a) => sum + a.marksAwarded, 0);
    submission.percentage = submission.maxMarks > 0
      ? Math.round((submission.marksObtained / submission.maxMarks) * 100)
      : 0;
    submission.editedAt = new Date();
    submission.editedBy = req.user.id;

    await submission.save(); // the model sets grade and isPassed
    await sendReview(res, submission);
  } catch (error) {
    console.error("Edit result error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// Hide results whose publish timer has run out. Runs before results are read.
const expirePublished = () => TestSubmission.updateMany(
  { isPublished: true, publishUntil: { $lte: new Date() } },
  { $set: { isPublished: false, publishUntil: null, publishedAt: null, publishedBy: null } }
);

async function gradeAndSave(test, student, answers, startedAt, timeTaken) {
    // Get attempt number
    const attemptCount = await TestSubmission.countDocuments({
      testId: test._id,
      studentId: student._id,
    });
 
    // ── Evaluate answers ──────────────────────────────
    const questionIds = answers.map((a) => a.questionId);
    const questions   = await Question.find({ _id: { $in: questionIds } });
    const questionMap = {};
    questions.forEach((q) => { questionMap[q._id.toString()] = q; });
 
    let marksObtained   = 0;
    let correctAnswers  = 0;
    let wrongAnswers    = 0;
    let skippedQuestions = 0;
 
    const evaluatedAnswers = answers.map((answer) => {
      const question = questionMap[answer.questionId?.toString()];
      if (!question) return null;
 
      let isCorrect     = false;
      let marksAwarded  = 0;
      let correctAnswer = "";
 
      if (question.questionType === "mcq") {
        // Find correct option
        const correctOption = question.options.find((o) => o.isCorrect);
        correctAnswer = correctOption?.text || "";
 
        if (!answer.selectedOption) {
          skippedQuestions++;
        } else if (answer.selectedOption === correctAnswer) {
          isCorrect    = true;
          marksAwarded = question.marks;
          correctAnswers++;
        } else {
          wrongAnswers++;
        }
      } else if (question.questionType === "truefalse") {
        correctAnswer = question.correctAnswer;
        if (!answer.selectedOption) {
          skippedQuestions++;
        } else if (
          answer.selectedOption?.toLowerCase() === correctAnswer?.toLowerCase()
        ) {
          isCorrect    = true;
          marksAwarded = question.marks;
          correctAnswers++;
        } else {
          wrongAnswers++;
        }
      } else {
        // Short answer — manual grading, mark as pending
        correctAnswer = question.correctAnswer;
        skippedQuestions++;
      }
 
      marksObtained += marksAwarded;
 
      return {
        questionId:     question._id,
        questionText:   question.questionText,
        selectedOption: answer.selectedOption || "",
        correctAnswer,
        options:        optionTexts(question),
        isCorrect,
        marksAwarded,
        maxMarks:       question.marks,
        timeTaken:      answer.timeTaken || 0,
      };
    }).filter(Boolean);
 
    const totalQuestions     = evaluatedAnswers.length;
    const attemptedQuestions = totalQuestions - skippedQuestions;
    const percentage         = test.maxMarks > 0
      ? Math.round((marksObtained / test.maxMarks) * 100)
      : 0;
 
    // ── Determine exam type from test name ────────────
    const testNameLower = (test.testName || "").toLowerCase();
    const examType =
      testNameLower.includes("semester") || testNameLower.includes("final")
        ? "semester"
        : "monthly";
 
    // ── Create submission ─────────────────────────────
    const submission = await TestSubmission.create({
      testId:      test._id,
      studentId:   student._id,
      testName:    test.testName,
      courseName:  test.courseId?.courseFullName || test.courseName,
      courseId:    test.courseId?._id,
      studentName: student.fullName,
      admissionNo: student.admissionNo,
      examType,
      answers:     evaluatedAnswers,
      totalQuestions,
      attemptedQuestions,
      correctAnswers,
      wrongAnswers,
      skippedQuestions,
      marksObtained,
      maxMarks:    test.maxMarks,
      percentage,
      passMarks:   40,
      startedAt:   startedAt || new Date(),
      submittedAt: new Date(),
      timeTaken:   timeTaken || 0,
      status:      "completed",
      attemptNumber: attemptCount + 1,
    });
 
    // ── Update test stats ─────────────────────────────
    await Test.findByIdAndUpdate(test._id, {
      $inc: { totalAttempts: 1 },
    });

    return submission;
}

exports.submitTest = async (req, res) => {
  try {
    const { answers = [], sessionId } = req.body;

    const test = await Test.findById(req.params.id).populate("courseId");
    if (!test) {
      return res.status(404).json({ success: false, message: "Test not found" });
    }

    const student = await Student.findOne({ studentId: req.user.studentId });
    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const session = await TestSession.findOne({
      testId: test._id, studentId: student._id, status: "in_progress",
    }).sort({ createdAt: -1 });

    let submission = null;
    if (session) {
      // Past the deadline only the answers saved during the exam count
      const late = session.autoSubmitEnabled &&
        Date.now() > sessionDeadline(session, test) + SUBMIT_GRACE_MS;
      submission = await finalizeSession(session, test, student, mergeAnswers(session, late ? [] : answers), late);
    }

    if (!submission) {
      // Already submitted (for example by the auto-submit job)
      const done = sessionId && await TestSession.exists({
        _id: sessionId, testId: test._id, studentId: student._id, status: "submitted",
      });
      if (!done) {
        return res.status(400).json({ success: false, message: "No running exam to submit" });
      }
    }

    res.status(201).json({
      success: true,
      message: "Test submitted successfully",
      data: { submissionId: submission?._id },
    });
  } catch (error) {
    console.error("Submit test error:", error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Save answers while the exam is running
// @route   PUT /api/exam/tests/:id/answers
// @access  Private (Student)
exports.saveAnswers = async (req, res) => {
  try {
    const { sessionId, answers = [] } = req.body;
    const student = await Student.findOne({ studentId: req.user.studentId });
    const test = await Test.findById(req.params.id);
    const session = student && test && await TestSession.findOne({
      _id: sessionId, testId: test._id, studentId: student._id, status: "in_progress",
    });
    if (!session || Date.now() > sessionDeadline(session, test) + SUBMIT_GRACE_MS) {
      return res.status(400).json({ success: false, message: "Exam is closed" });
    }
    if (answers.length) {
      await TestSession.bulkWrite(answers.map(a => ({
        updateOne: {
          filter: { _id: session._id, status: "in_progress", "assignedQuestions.questionId": a.questionId },
          update: { $set: { "assignedQuestions.$.selectedAnswer": String(a.selectedOption || "") } },
        },
      })));
    }
    res.json({ success: true });
  } catch (error) {
    console.error("Save answers error:", error);
    res.status(500).json({ success: false, message: "Server error" });
  }
};

// Submits exams whose time ran out while the student was away
let autoSubmitRunning = false;
exports.autoSubmitExpiredSessions = async () => {
  if (autoSubmitRunning) return;
  autoSubmitRunning = true;
  try {
    const sessions = await TestSession.find({ status: "in_progress", autoSubmitEnabled: true });
    for (const session of sessions) {
      try {
        const test = await Test.findById(session.testId).populate("courseId");
        const student = await Student.findById(session.studentId);
        if (!test || !student) {
          await TestSession.updateOne({ _id: session._id }, { $set: { status: "expired" } });
        } else if (Date.now() > sessionDeadline(session, test) + SUBMIT_GRACE_MS) {
          await finalizeSession(session, test, student, mergeAnswers(session), true);
          console.log(`Auto-submitted exam for ${student.studentId}`);
        }
      } catch (error) {
        console.error(`Auto-submit failed for session ${session._id}:`, error.message);
      }
    }
  } catch (error) {
    console.error("Auto-submit job error:", error.message);
  } finally {
    autoSubmitRunning = false;
  }
};

/// @desc    Get test results for admin (all students for a test)
// @route   GET /api/tests/:id/results
// @access  Private (Admin/Faculty)
exports.getTestResults = async (req, res) => {
  try {
    await expirePublished();
    const submissions = await TestSubmission.find({ testId: req.params.id })
      .populate("studentId", "fullName admissionNo studentId")
      .sort({ marksObtained: -1 });
 
    const test = await Test.findById(req.params.id).select(
      "testName maxMarks totalAttempts"
    );
 
    if (!test) {
      return res.status(404).json({ success: false, message: "Test not found" });
    }
 
    // Summary stats
    const totalAttempts = submissions.length;
    const passed        = submissions.filter((s) => s.isPassed).length;
    const avgScore      = totalAttempts
      ? Math.round(
          submissions.reduce((sum, s) => sum + s.percentage, 0) / totalAttempts
        )
      : 0;
    const highest = totalAttempts
      ? Math.max(...submissions.map((s) => s.marksObtained))
      : 0;
 
    res.json({
      success: true,
      data: {
        test,
        summary: { totalAttempts, passed, failed: totalAttempts - passed, avgScore, highest },
        submissions,
      },
    });
  } catch (error) {
    console.error("Get test results error:", error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};

// @desc    Get all results for a specific student (for marksheet)
// @route   GET /api/tests/student/:studentId/results
// @access  Private (Admin)
exports.getStudentResults = async (req, res) => {
  try {
    await expirePublished();
    const mongoose = require("mongoose");
    const { studentId } = req.params;
    const isObjectId = mongoose.Types.ObjectId.isValid(studentId);
    const query = isObjectId ? { _id: studentId } : { studentId };
    const selectFields = "fullName admissionNo studentId course fatherName admissionDate city";

    // ✅ Search Student first, then fallback to other collections
    let student = await Student.findOne(query).select(selectFields);

    // ✅ Fallback — try Admission/Completed model if not in Student collection
    if (!student) {
      try {
        const Admission = require('../models/Admission'); // adjust model name
        student = await Admission.findOne(query).select(selectFields);
        console.log("📌 Found in Admission collection:", student?.fullName);
      } catch (e) {
        console.log("📌 No Admission model or not found there either");
      }
    }

    if (!student) {
      return res.status(404).json({ 
        success: false, 
        message: "Student not found in any collection" 
      });
    }

    // ✅ Even if found, submissions may be empty (student never took exam)
    const submissions = await TestSubmission.find({ studentId: student._id })
      .sort({ submittedAt: 1 })
      .select("-answers");

    const monthlyExams  = submissions.filter((s) => s.examType === "monthly");
    const semesterExams = submissions.filter((s) => s.examType === "semester");

    const totalMarksObtained = submissions.reduce((s, r) => s + r.marksObtained, 0);
    const totalMaxMarks      = submissions.reduce((s, r) => s + r.maxMarks, 0);
    const overallPercentage  = totalMaxMarks
      ? Math.round((totalMarksObtained / totalMaxMarks) * 100)
      : 0;

    let overallGrade = "F";
    if      (overallPercentage >= 90) overallGrade = "A+";
    else if (overallPercentage >= 80) overallGrade = "A";
    else if (overallPercentage >= 70) overallGrade = "B+";
    else if (overallPercentage >= 60) overallGrade = "B";
    else if (overallPercentage >= 50) overallGrade = "C";
    else if (overallPercentage >= 40) overallGrade = "D";

    res.json({
      success: true,
      data: {
        student,
        monthlyExams,
        semesterExams,
        summary: {
          totalExams:          submissions.length,
          totalMonthly:        monthlyExams.length,
          totalSemester:       semesterExams.length,
          passed:              submissions.filter((s) => s.isPassed).length,
          totalMarksObtained,
          totalMaxMarks,
          overallPercentage,
          overallGrade,
        },
      },
    });
  } catch (error) {
    console.error("Get student results error:", error);
    res.status(500).json({ success: false, message: "Server error", error: error.message });
  }
};
 

// @desc    Get available questions for test creation
// @route   GET /api/exam/questions/available
// @access  Private (Admin/Faculty)
exports.getAvailableQuestions = async (req, res) => {
  try {
    const { courseId, courseIds, semesters, topics, topicSelections } = req.query;

    const query = { isActive: true };

    if (courseIds) {
      query.courseId = { $in: courseIds.split(',').filter(Boolean) };
    } else if (courseId) {
      query.courseId = courseId;
      if (semesters) {
        query.semester = { $in: semesters.split(',').filter(Boolean) };
      }
    } else {
      return res.status(400).json({
        success: false,
        message: "courseId or courseIds is required"
      });
    }

    if (topicSelections) {
      // Regular mode with subtopic-level granularity:
      // topicSelections = JSON string: [{ topic, subtopics: null | [names] }]
      // subtopics: null  → match the whole topic (any/no subtopic tag)
      // subtopics: [...] → match only questions tagged with one of these subtopics
      let parsed;
      try {
        parsed = JSON.parse(topicSelections);
      } catch {
        return res.status(400).json({ success: false, message: 'Invalid topicSelections format' });
      }

      if (!Array.isArray(parsed) || parsed.length === 0) {
        return res.json({ success: true, data: { availableQuestions: 0 } });
      }

      query.$or = parsed.map(sel => {
        if (!sel.subtopics || sel.subtopics.length === 0) {
          return { topic: sel.topic };
        }
        return { topic: sel.topic, subtopic: { $in: sel.subtopics } };
      });
    } else if (topics) {
      // Semester mode: flat topic name list
      query.topic = { $in: topics.split(',').filter(Boolean) };
    } else {
      return res.status(400).json({
        success: false,
        message: "topics or topicSelections is required"
      });
    }

    const rawQuestions = await Question.find(query).select('topic questionText').lean();
    const deduped = dedupeQuestionsByText(rawQuestions);

    const byTopic = {};
    deduped.forEach(q => {
      byTopic[q.topic] = (byTopic[q.topic] || 0) + 1;
    });

    res.json({
      success: true,
      data: { availableQuestions: deduped.length, byTopic }
    });

  } catch (error) {
    console.error("Get available questions error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

exports.getStudentTests = async (req, res) => {
  try {
    await syncTestStatuses();
    const Student = require('../models/Student');
    const User = require('../models/user');

    const userRecord = await User.findById(req.user.id).select('studentId');
    if (!userRecord?.studentId) {
      return res.status(404).json({
        success: false,
        message: "Student ID not found on user account"
      });
    }

    const student = await Student.findOne({ studentId: userRecord.studentId })
      .select('batchTime enrolledBatches studentId _id fullName courseCode additionalCourses');

    if (!student) {
      return res.status(404).json({
        success: false,
        message: "Student not found"
      });
    }

    // Fetch all potentially-visible tests; fine-grained eligibility applied per mode below
    const tests = await Test.find({
      status: { $in: ['active', 'scheduled', 'completed'] },
      examMode: { $in: ['regular', 'semester'] }
    })
      .populate('courseId', 'courseFullName')
      .select('-questionPool')
      .sort({ scheduledDate: -1 });

    // ── Regular-mode gate: TeacherBatch assignment + course match ──
    const TeacherBatch = require('../models/TeacherBatch');
    const regularTests = tests.filter(t => t.examMode === 'regular');
    const allowedRegularTestIds = new Set();

    if (regularTests.length > 0) {
      const allTeacherBatchIds = new Set();
      regularTests.forEach(t => {
        (t.teacherBatchIds && t.teacherBatchIds.length > 0 ? t.teacherBatchIds : [t.teacherBatchId])
          .filter(Boolean)
          .forEach(id => allTeacherBatchIds.add(id.toString()));
      });
      const relevantTeacherBatches = await TeacherBatch.find({ _id: { $in: [...allTeacherBatchIds] } })
        .select('assignedStudents batch')
        .lean();

      const tbMap = {};
      relevantTeacherBatches.forEach(tb => { tbMap[tb._id.toString()] = tb; });

      regularTests.forEach(t => {
        if (t.eligibleStudentIds && t.eligibleStudentIds.length > 0) {
          const isEligible = t.eligibleStudentIds.some(id => id.toString() === student._id.toString());
          if (isEligible) allowedRegularTestIds.add(t._id.toString());
          return;
        }

        const testTeacherBatchIds = (t.teacherBatchIds && t.teacherBatchIds.length > 0
          ? t.teacherBatchIds
          : [t.teacherBatchId]
        ).filter(Boolean).map(id => id.toString());

        const matchedTb = testTeacherBatchIds
          .map(id => tbMap[id])
          .find(tb => tb && (tb.assignedStudents || []).some(as =>
            as && as.student && as.student.toString() === student._id.toString() &&
            (as.isActive !== undefined ? as.isActive : true)
          ));

        if (!matchedTb) return;

        if (t.relevantCourseIds && t.relevantCourseIds.length > 0) {
          const studentCourseId = exports.resolveStudentCourseIdForBatch(student, matchedTb.batch);
          const matches = studentCourseId && t.relevantCourseIds.some(cid => cid.toString() === studentCourseId);
          if (!matches) return;
        }

        allowedRegularTestIds.add(t._id.toString());
      });
    }

    // ── Semester-mode gate: course match + manual activation ──
    const semesterTests = tests.filter(t => t.examMode === 'semester');
    const allowedSemesterTestIds = new Set();

    semesterTests.forEach(t => {
      const isActivated = (t.activatedStudentIds || []).some(id => id.toString() === student._id.toString());
      if (!isActivated) return;

      const targetCourseId = t.courseId?._id?.toString() || t.courseId?.toString();
      const studentCourseId = student.courseCode ? student.courseCode.toString() : null;
      const matchesBase = studentCourseId && studentCourseId === targetCourseId;
      const matchesAdditional = (student.additionalCourses || []).some(
        ac => ac.isActive && ac.courseId && ac.courseId.toString() === targetCourseId
      );

      if (matchesBase || matchesAdditional) {
        allowedSemesterTestIds.add(t._id.toString());
      }
    });

    const visibleTests = tests.filter(t =>
      (t.examMode === 'regular' && allowedRegularTestIds.has(t._id.toString())) ||
      (t.examMode === 'semester' && allowedSemesterTestIds.has(t._id.toString()))
    );

    // "Attempted" means a submission exists (or the session was closed)
    const submissions = await TestSubmission.find({ studentId: student._id }).select('testId');
    const attemptedSessions = await TestSession.find({
      studentId: student._id
    }).select('testId status');

    const attemptedIds = new Set(submissions.map(s => s.testId.toString()));
    const inProgressIds = new Set();
    attemptedSessions.forEach(session => {
      const id = session.testId.toString();
      if (session.status === 'in_progress') inProgressIds.add(id);
      else if (session.status !== 'not_started') attemptedIds.add(id);
    });

    const formattedTests = visibleTests.map(test => ({
      _id: test._id,
      testName: test.testName,
      description: test.description,
      courseName: test.courseId?.courseFullName || test.courseName,
      duration: test.duration,
      maxMarks: test.maxMarks,
      questionsPerStudent: test.questionsPerStudent,
      scheduledDate: test.scheduledDate,
      startTime: test.startTime,
      endTime: test.endTime,
      status: test.status,
      allowMultipleAttempts: test.allowMultipleAttempts,
      attempted: attemptedIds.has(test._id.toString()),
      inProgress: inProgressIds.has(test._id.toString()) &&
        (test.allowMultipleAttempts || !attemptedIds.has(test._id.toString()))
    }));

    res.json({
      success: true,
      count: formattedTests.length,
      data: formattedTests
    });

  } catch (error) {
    console.error("Get student tests error:", error);
    res.status(500).json({
      success: false,
      message: "Server error",
      error: error.message
    });
  }
};

// @desc    Admin publishes a student's result
// @route   PUT /api/exam/submissions/:submissionId/publish
// @access  Private (Admin)
exports.publishResult = async (req, res) => {
  try {
    const { submissionId } = req.params;
    const { publish } = req.body; // true or false
    const minutes = Number(req.body.minutes) || 0; // 0 = no timer

    const submission = await TestSubmission.findByIdAndUpdate(
      submissionId,
      {
        isPublished: publish,
        publishedAt: publish ? new Date() : null,
        publishedBy: publish ? req.user.id : null,
        publishUntil: publish && minutes > 0 ? new Date(Date.now() + minutes * 60 * 1000) : null
      },
      { new: true }
    ).populate('studentId', 'fullName studentId');

    if (!submission) {
      return res.status(404).json({
        success: false,
        message: "Submission not found"
      });
    }

    res.json({
      success: true,
      message: publish
        ? `Result published for ${submission.studentId?.fullName}`
        : `Result hidden for ${submission.studentId?.fullName}`,
      data: submission
    });

  } catch (error) {
    console.error("Publish result error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Get all submissions for a test (admin view)
// @route   GET /api/exam/tests/:id/submissions
// @access  Private (Admin)
exports.getTestSubmissions = async (req, res) => {
  try {
    await expirePublished();
    const submissions = await TestSubmission.find({ testId: req.params.id })
      .populate('studentId', 'fullName studentId admissionNo course batchTime')
      .sort({ submittedAt: -1 })
      .select('-answers');

    const test = await Test.findById(req.params.id)
      .select('testName maxMarks status');

    if (!test) {
      return res.status(404).json({ success: false, message: "Test not found" });
    }

    res.json({
      success: true,
      count: submissions.length,
      data: {
        test,
        submissions: submissions.map(s => ({
          _id: s._id,
          student: s.studentId,
          studentName: s.studentName,
          marksObtained: s.marksObtained,
          maxMarks: s.maxMarks,
          percentage: s.percentage,
          grade: s.grade,
          isPassed: s.isPassed,
          submittedAt: s.submittedAt,
          isPublished: s.isPublished,
          publishedAt: s.publishedAt,
          secondsLeft: s.publishUntil
            ? Math.max(0, Math.ceil((s.publishUntil - Date.now()) / 1000))
            : null
        }))
      }
    });

  } catch (error) {
    console.error("Get submissions error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Student gets their published results
// @route   GET /api/exam/tests/student/my-results
// @access  Private (Student)
exports.getMyResults = async (req, res) => {
  try {
    await expirePublished();
    const User = require('../models/user');
    const userRecord = await User.findById(req.user.id).select('studentId');
    const student = await Student.findOne({ studentId: userRecord.studentId });

    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    // Only return PUBLISHED results
    const results = await TestSubmission.find({
      studentId: student._id,
      isPublished: true        // ← key filter
    })
    .sort({ submittedAt: -1 })
    .select('-answers');

    res.json({
      success: true,
      count: results.length,
      data: results
    });

  } catch (error) {
    console.error("Get my results error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// @desc    Student marksheet (all published results)
// @route   GET /api/exam/tests/student/marksheet
// @access  Private (Student)
exports.getMyMarksheet = async (req, res) => {
  try {
    await expirePublished();
    const User = require('../models/user');
    const userRecord = await User.findById(req.user.id).select('studentId');
    const student = await Student.findOne({ studentId: userRecord.studentId })
      .select('fullName studentId admissionNo course batchTime admissionDate fatherName photo');

    if (!student) {
      return res.status(404).json({ success: false, message: "Student not found" });
    }

    const results = await TestSubmission.find({
      studentId: student._id,
      isPublished: true
    }).sort({ submittedAt: 1 }).select('-answers');

    const monthlyExams  = results.filter(r => r.examType === 'monthly');
    const semesterExams = results.filter(r => r.examType === 'semester');

    const totalMarksObtained = results.reduce((s, r) => s + r.marksObtained, 0);
    const totalMaxMarks      = results.reduce((s, r) => s + r.maxMarks, 0);
    const overallPercentage  = totalMaxMarks
      ? Math.round((totalMarksObtained / totalMaxMarks) * 100)
      : 0;

    let overallGrade = 'F';
    if      (overallPercentage >= 90) overallGrade = 'A+';
    else if (overallPercentage >= 80) overallGrade = 'A';
    else if (overallPercentage >= 70) overallGrade = 'B+';
    else if (overallPercentage >= 60) overallGrade = 'B';
    else if (overallPercentage >= 50) overallGrade = 'C';
    else if (overallPercentage >= 40) overallGrade = 'D';

    res.json({
      success: true,
      data: {
        student,
        monthlyExams,
        semesterExams,
        // Lets the page reload when the next timed result expires
        refreshInSeconds: Math.min(...results.filter(r => r.publishUntil)
          .map(r => Math.max(1, Math.ceil((r.publishUntil - Date.now()) / 1000)))) || null,
        summary: {
          totalExams: results.length,
          passed: results.filter(r => r.isPassed).length,
          failed: results.filter(r => !r.isPassed).length,
          totalMarksObtained,
          totalMaxMarks,
          overallPercentage,
          overallGrade
        }
      }
    });

  } catch (error) {
    console.error("Marksheet error:", error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const SENTINEL_COMPLETION_DATE_REGULAR = new Date(0);

// ── Internal: resolve which students study which course, WITHIN this specific batch ──
async function getRegularBatchCourseGroups(facultyId, batchId) {
  const User = require('../models/user');
  const TeacherBatch = require('../models/TeacherBatch');
  const Student = require('../models/Student');
  const Course = require('../models/Course');
  const mongoose = require('mongoose');

  const facultyUser = await User.findOne({
    facultyId: new mongoose.Types.ObjectId(facultyId),
    role: 'instructor'
  }).select('_id').lean();

  if (!facultyUser) {
    throw { status: 404, message: 'Faculty user account not found' };
  }

  const teacherBatch = await TeacherBatch.findOne({
    teacher: facultyUser._id,
    batch: batchId,
    isActive: true
  }).lean();

  if (!teacherBatch) {
    throw { status: 404, message: 'This faculty is not assigned to that batch' };
  }

  const activeAssigned = (teacherBatch.assignedStudents || [])
    .filter(s => s && s.student && (s.isActive !== undefined ? s.isActive : true));
  const activeStudentIds = activeAssigned.map(s => s.student);

  if (activeStudentIds.length === 0) {
    throw { status: 400, message: 'No active students assigned to this faculty in this batch' };
  }

  const students = await Student.find({ _id: { $in: activeStudentIds } })
    .select('courseCode additionalCourses')
    .lean();

  const bIdStr = batchId.toString();
  const courseGroupMap = {}; // courseId -> Set(studentId)

  students.forEach(s => {
    let applicableCourseId = s.courseCode ? s.courseCode.toString() : null;
    if (s.additionalCourses?.length > 0) {
      const ac = s.additionalCourses.find(
        a => a.isActive && a.courseId && a.batchId && a.batchId.toString() === bIdStr
      );
      if (ac) applicableCourseId = ac.courseId.toString();
    }
    if (!applicableCourseId) return;
    if (!courseGroupMap[applicableCourseId]) courseGroupMap[applicableCourseId] = new Set();
    courseGroupMap[applicableCourseId].add(s._id.toString());
  });

  const courseIds = Object.keys(courseGroupMap);
  const courses = courseIds.length > 0
    ? await Course.find({ _id: { $in: courseIds } }).select('courseFullName syllabus').lean()
    : [];
  const courseMap = {};
  courses.forEach(c => { courseMap[c._id.toString()] = c; });

  return { teacherBatch, courseGroupMap, courseMap };
}

// ── Multi-batch version: resolve course groups across SEVERAL faculty+batch pairs ──
async function getRegularBatchCourseGroupsMulti(facultyId, batchIds) {
  const User = require('../models/user');
  const TeacherBatch = require('../models/TeacherBatch');
  const Student = require('../models/Student');
  const Course = require('../models/Course');
  const mongoose = require('mongoose');

  const facultyUser = await User.findOne({
    facultyId: new mongoose.Types.ObjectId(facultyId),
    role: 'instructor'
  }).select('_id').lean();

  if (!facultyUser) {
    throw { status: 404, message: 'Faculty user account not found' };
  }

  const teacherBatches = await TeacherBatch.find({
    teacher: facultyUser._id,
    batch: { $in: batchIds },
    isActive: true
  }).lean();

  if (teacherBatches.length === 0) {
    throw { status: 404, message: 'This faculty is not assigned to any of the selected batches' };
  }

  // courseGroupMap: courseId -> Set of "studentId|batchId" pairs
  // (kept per-batch since a student's course can differ per batch via additionalCourses)
  const courseGroupMap = {};

  for (const teacherBatch of teacherBatches) {
    const bIdStr = teacherBatch.batch.toString();
    const activeAssigned = (teacherBatch.assignedStudents || [])
      .filter(s => s && s.student && (s.isActive !== undefined ? s.isActive : true));
    const studentIds = activeAssigned.map(s => s.student);

    if (studentIds.length === 0) continue;

    const students = await Student.find({ _id: { $in: studentIds } })
      .select('courseCode additionalCourses')
      .lean();

    students.forEach(s => {
      let applicableCourseId = s.courseCode ? s.courseCode.toString() : null;
      if (s.additionalCourses?.length > 0) {
        const ac = s.additionalCourses.find(
          a => a.isActive && a.courseId && a.batchId && a.batchId.toString() === bIdStr
        );
        if (ac) applicableCourseId = ac.courseId.toString();
      }
      if (!applicableCourseId) return;
      if (!courseGroupMap[applicableCourseId]) courseGroupMap[applicableCourseId] = new Set();
      courseGroupMap[applicableCourseId].add(`${s._id.toString()}|${bIdStr}`);
    });
  }

  const courseIds = Object.keys(courseGroupMap);
  const courses = courseIds.length > 0
    ? await Course.find({ _id: { $in: courseIds } }).select('courseFullName syllabus').lean()
    : [];
  const courseMap = {};
  courses.forEach(c => { courseMap[c._id.toString()] = c; });

  return { teacherBatches, courseGroupMap, courseMap };
}

// ── Multi-batch version of resolveRegularExamContext ──
async function resolveRegularExamContextMulti(facultyId, batchIds, selectedCourseIds) {
  const Course = require('../models/Course');
  const TopicCompletion = require('../models/TopicCompletion');

  const { teacherBatches, courseGroupMap, courseMap } = await getRegularBatchCourseGroupsMulti(facultyId, batchIds);

  let entries = Object.entries(courseGroupMap);
  if (selectedCourseIds && selectedCourseIds.length > 0) {
    entries = entries.filter(([cid]) => selectedCourseIds.includes(cid));
  }

  if (entries.length === 0) {
    throw { status: 400, message: 'No matching courses found for this selection' };
  }

  const courseIds = entries.map(([cid]) => cid);
  const topicMap = new Map();

  for (const [cid, pairSet] of entries) {
    const course = courseMap[cid];
    if (!course) continue;
    const studentIds = [...new Set([...pairSet].map(p => p.split('|')[0]))];

    const completions = await TopicCompletion.find({
      courseId: cid,
      studentIds: { $in: studentIds },
    }).select('completedTopicKeys completedSubtopicKeys studentIds date').lean();

    const topicTaught = {}, topicCompleted = {}, subtopicTaught = {}, subtopicCompleted = {};
    studentIds.forEach(sid => {
      topicTaught[sid] = new Set(); topicCompleted[sid] = new Set();
      subtopicTaught[sid] = new Set(); subtopicCompleted[sid] = new Set();
    });

    completions.forEach(c => {
      const isSentinel = new Date(c.date).getTime() === SENTINEL_COMPLETION_DATE_REGULAR.getTime();
      (c.studentIds || []).forEach(sid => {
        const sidStr = sid.toString();
        if (!topicTaught[sidStr]) return;
        (c.completedTopicKeys || []).forEach(k => {
          if (isSentinel) topicCompleted[sidStr].add(k); else topicTaught[sidStr].add(k);
        });
        (c.completedSubtopicKeys || []).forEach(k => {
          if (isSentinel) subtopicCompleted[sidStr].add(k); else subtopicTaught[sidStr].add(k);
        });
      });
    });

    (course.syllabus || []).forEach((sem, sIdx) => {
      (sem.topics || []).forEach((topic, tIdx) => {
        const topicKey = `${sIdx}_${tIdx}`;
        const tCompleted = studentIds.some(sid => topicCompleted[sid]?.has(topicKey));
        const tTaught = studentIds.some(sid => topicTaught[sid]?.has(topicKey));

        const eligibleSubs = [];
        (topic.subtopics || []).forEach((sub, subIdx) => {
          const subKey = `${sIdx}_${tIdx}_${subIdx}`;
          const sCompleted = studentIds.some(sid => subtopicCompleted[sid]?.has(subKey));
          const sTaught = studentIds.some(sid => subtopicTaught[sid]?.has(subKey));
          if (sCompleted || sTaught) eligibleSubs.push(sub.name.trim());
        });

        if (tCompleted || tTaught || eligibleSubs.length > 0) {
          const key = topic.name.trim().toLowerCase();
          if (!topicMap.has(key)) topicMap.set(key, { name: topic.name.trim(), subtopics: new Set() });
          eligibleSubs.forEach(n => topicMap.get(key).subtopics.add(n));
        }
      });
    });
  }

  const topics = [...topicMap.values()].map(t => ({ name: t.name, subtopics: [...t.subtopics] }));

  return {
    teacherBatches,
    courseIds,
    courses: courseIds.map(cid => ({ _id: cid, name: courseMap[cid]?.courseFullName || 'Unknown Course' })),
    topics
  };
}

// ── Given a student doc + a batchId, resolve which course applies to them IN that batch ──
function resolveStudentCourseIdForBatch(student, batchId) {
  if (!student || !batchId) return null;
  let applicableCourseId = student.courseCode ? student.courseCode.toString() : null;
  if (student.additionalCourses?.length > 0) {
    const ac = student.additionalCourses.find(
      a => a.isActive && a.courseId && a.batchId && a.batchId.toString() === batchId.toString()
    );
    if (ac) applicableCourseId = ac.courseId.toString();
  }
  return applicableCourseId;
}

exports.getRegularExamStudents = async (req, res) => {
  try {
    const { facultyId, batchIds, courseIds } = req.query;
    if (!facultyId || !batchIds) {
      return res.status(400).json({ success: false, message: 'facultyId and batchIds are required' });
    }
    if (!courseIds) {
      return res.status(400).json({ success: false, message: 'courseIds is required — select at least one course' });
    }

    const batchIdList = batchIds.split(',').filter(Boolean);
    const selectedCourseIds = courseIds.split(',').filter(Boolean);

    const { courseGroupMap, courseMap } = await getRegularBatchCourseGroupsMulti(facultyId, batchIdList);

    const entries = Object.entries(courseGroupMap).filter(([cid]) => selectedCourseIds.includes(cid));
    if (entries.length === 0) {
      return res.status(400).json({ success: false, message: 'No matching courses found for this selection' });
    }

    const courses = [];
    for (const [cid, pairSet] of entries) {
      const studentIds = [...new Set([...pairSet].map(p => p.split('|')[0]))];
      const students = await Student.find({ _id: { $in: studentIds } })
        .select('studentId fullName')
        .sort({ fullName: 1 })
        .lean();

      courses.push({
        courseId: cid,
        courseName: courseMap[cid]?.courseFullName || 'Unknown Course',
        students: students.map(s => ({ _id: s._id, studentId: s.studentId, fullName: s.fullName }))
      });
    }

    courses.sort((a, b) => a.courseName.localeCompare(b.courseName));

    res.json({ success: true, data: { courses } });
  } catch (error) {
    console.error('Get regular exam students error:', error);
    res.status(error.status || 500).json({ success: false, message: error.message || 'Server error' });
  }
};

exports.getRegularExamCourses = async (req, res) => {
  try {
    const { facultyId, batchIds } = req.query;
    if (!facultyId || !batchIds) {
      return res.status(400).json({ success: false, message: 'facultyId and batchIds are required' });
    }

    const batchIdList = batchIds.split(',').filter(Boolean);
    const { courseGroupMap, courseMap } = await getRegularBatchCourseGroupsMulti(facultyId, batchIdList);

    const courses = Object.entries(courseGroupMap).map(([cid, pairSet]) => ({
      courseId: cid,
      courseName: courseMap[cid]?.courseFullName || 'Unknown Course',
      studentCount: new Set([...pairSet].map(p => p.split('|')[0])).size
    })).sort((a, b) => a.courseName.localeCompare(b.courseName));

    res.json({ success: true, data: { courses } });
  } catch (error) {
    console.error('Get regular exam courses error:', error);
    res.status(error.status || 500).json({ success: false, message: error.message || 'Server error' });
  }
};

// ── Resolve topics (deduplicated, with subtopics) for SELECTED courses only ──
async function resolveRegularExamContext(facultyId, batchId, selectedCourseIds) {
  const Course = require('../models/Course');
  const TopicCompletion = require('../models/TopicCompletion');

  const { teacherBatch, courseGroupMap, courseMap } = await getRegularBatchCourseGroups(facultyId, batchId);

  let entries = Object.entries(courseGroupMap);
  if (selectedCourseIds && selectedCourseIds.length > 0) {
    entries = entries.filter(([cid]) => selectedCourseIds.includes(cid));
  }

  if (entries.length === 0) {
    throw { status: 400, message: 'No matching courses found for this selection' };
  }

  const courseIds = entries.map(([cid]) => cid);

  // Deduplicated topic map (by name), each with a merged, deduplicated subtopic name list
  const topicMap = new Map(); // key: lowercase topic name -> { name, subtopics: Set }

  for (const [cid, sidSet] of entries) {
    const course = courseMap[cid];
    if (!course) continue;
    const studentIds = [...sidSet];

    const completions = await TopicCompletion.find({
      courseId: cid,
      studentIds: { $in: studentIds },
    }).select('completedTopicKeys completedSubtopicKeys studentIds date').lean();

    const topicTaught = {}, topicCompleted = {}, subtopicTaught = {}, subtopicCompleted = {};
    studentIds.forEach(sid => {
      topicTaught[sid] = new Set(); topicCompleted[sid] = new Set();
      subtopicTaught[sid] = new Set(); subtopicCompleted[sid] = new Set();
    });

    completions.forEach(c => {
      const isSentinel = new Date(c.date).getTime() === SENTINEL_COMPLETION_DATE_REGULAR.getTime();
      (c.studentIds || []).forEach(sid => {
        const sidStr = sid.toString();
        if (!topicTaught[sidStr]) return;
        (c.completedTopicKeys || []).forEach(k => {
          if (isSentinel) topicCompleted[sidStr].add(k); else topicTaught[sidStr].add(k);
        });
        (c.completedSubtopicKeys || []).forEach(k => {
          if (isSentinel) subtopicCompleted[sidStr].add(k); else subtopicTaught[sidStr].add(k);
        });
      });
    });

    (course.syllabus || []).forEach((sem, sIdx) => {
      (sem.topics || []).forEach((topic, tIdx) => {
        const topicKey = `${sIdx}_${tIdx}`;
        const tCompleted = studentIds.some(sid => topicCompleted[sid]?.has(topicKey));
        const tTaught = studentIds.some(sid => topicTaught[sid]?.has(topicKey));

        const eligibleSubs = [];
        (topic.subtopics || []).forEach((sub, subIdx) => {
          const subKey = `${sIdx}_${tIdx}_${subIdx}`;
          const sCompleted = studentIds.some(sid => subtopicCompleted[sid]?.has(subKey));
          const sTaught = studentIds.some(sid => subtopicTaught[sid]?.has(subKey));
          if (sCompleted || sTaught) eligibleSubs.push(sub.name.trim());
        });

        if (tCompleted || tTaught || eligibleSubs.length > 0) {
          const key = topic.name.trim().toLowerCase();
          if (!topicMap.has(key)) {
            topicMap.set(key, { name: topic.name.trim(), subtopics: new Set() });
          }
          eligibleSubs.forEach(n => topicMap.get(key).subtopics.add(n));
        }
      });
    });
  }

  const topics = [...topicMap.values()].map(t => ({
    name: t.name,
    subtopics: [...t.subtopics]
  }));

  return {
    teacherBatch,
    courseIds,
    courses: courseIds.map(cid => ({ _id: cid, name: courseMap[cid]?.courseFullName || 'Unknown Course' })),
    topics
  };
}

// @desc    Get deduplicated topic+subtopic list for faculty+batch+selected courses — Regular exam step 2
// @route   GET /api/exam/tests/regular/topics?facultyId=X&batchId=Y&courseIds=A,B
exports.getRegularExamTopics = async (req, res) => {
  try {
    const { facultyId, batchIds, courseIds } = req.query;
    if (!facultyId || !batchIds) {
      return res.status(400).json({ success: false, message: 'facultyId and batchIds are required' });
    }
    if (!courseIds) {
      return res.status(400).json({ success: false, message: 'courseIds is required — select at least one course' });
    }

    const batchIdList = batchIds.split(',').filter(Boolean);
    const selectedCourseIds = courseIds.split(',').filter(Boolean);
    const context = await resolveRegularExamContextMulti(facultyId, batchIdList, selectedCourseIds);

    res.json({
      success: true,
      data: {
        courses: context.courses,
        courseIds: context.courseIds,
        topics: context.topics,
        totalTopics: context.topics.length
      }
    });
  } catch (error) {
    console.error('Get regular exam topics error:', error);
    res.status(error.status || 500).json({ success: false, message: error.message || 'Server error' });
  }
};

// @desc    Get eligibility vs attempted report for a specific test
// @route   GET /api/exam/tests/:id/eligibility-report
// @access  Private (Admin/Faculty)
exports.getTestEligibilityReport = async (req, res) => {
  try {
    const testId = req.params.id;
    const test = await Test.findById(testId)
      .populate('courseId', 'courseFullName courseShortName')
      .lean();

    if (!test) {
      return res.status(404).json({ success: false, message: 'Test not found' });
    }

    const Course = require('../models/Course');
    const allCourses = await Course.find({}).select('courseShortName').lean();
    const courseShortNameMap = {};
    allCourses.forEach(c => { courseShortNameMap[c._id.toString()] = c.courseShortName; });

    let eligibleStudents = [];
    let studentToBatch = null;

    const eligTeacherBatchIds = (test.teacherBatchIds && test.teacherBatchIds.length > 0
      ? test.teacherBatchIds
      : [test.teacherBatchId]
    ).filter(Boolean);

    if (test.examMode === 'regular' && test.eligibleStudentIds && test.eligibleStudentIds.length > 0) {
      // New-style: explicit list from the student picker is the source of truth
      eligibleStudents = await Student.find({ _id: { $in: test.eligibleStudentIds } })
        .select('studentId fullName courseCode additionalCourses')
        .lean();
    } else if (test.examMode === 'regular' && eligTeacherBatchIds.length > 0) {
      // Old tests without an explicit list: eligible = union of assignedStudents
      // across all selected TeacherBatches, each resolved against their own batch
      const TeacherBatch = require('../models/TeacherBatch');
      const tbs = await TeacherBatch.find({ _id: { $in: eligTeacherBatchIds } }).select('assignedStudents batch').lean();

     studentToBatch = new Map();
      tbs.forEach(tb => {
        (tb.assignedStudents || []).forEach(as => {
          if (as && as.student && (as.isActive !== undefined ? as.isActive : true)) {
            const sid = as.student.toString();
            if (!studentToBatch.has(sid)) studentToBatch.set(sid, tb.batch);
          }
        });
      });

      const studentIds = [...studentToBatch.keys()];
      const students = await Student.find({ _id: { $in: studentIds } })
        .select('studentId fullName courseCode additionalCourses')
        .lean();

      if (test.relevantCourseIds && test.relevantCourseIds.length > 0) {
        eligibleStudents = students.filter(s => {
          const batchForStudent = studentToBatch.get(s._id.toString());
          const cid = exports.resolveStudentCourseIdForBatch(s, batchForStudent);
          return cid && test.relevantCourseIds.some(rc => rc.toString() === cid);
        });
      } else {
        eligibleStudents = students;
      }
    } else {
      // Semester mode: eligible = students enrolled in this course (any batch),
      // via courseCode or an active additionalCourses entry — batch-independent
      const targetCourseId = test.courseId?._id?.toString() || test.courseId?.toString();

      // Active students plus anyone with a course on hold, same as Upcoming Exam Report
      const candidateStudents = await Student.find({
        isActive: true,
        $or: [
          { status: 'active' },
          { primaryCourseStatus: 'on_hold' },
          { additionalCourses: { $elemMatch: { status: 'on_hold', isActive: { $ne: false } } } },
        ],
      })
        .select('studentId fullName courseCode additionalCourses admissionDate manuallyDueExamKeys manualExamDateOverrides feeSchedule primaryCourseStatus')
        .populate('courseCode', 'examMonths courseShortName')
        .lean();

      eligibleStudents = candidateStudents.filter(s => {
        if (s.courseCode && s.courseCode._id?.toString() === targetCourseId) return true;
        return (s.additionalCourses || []).some(
          ac => ac.isActive && ac.courseId && ac.courseId.toString() === targetCourseId
        );
      });

      // ── Only keep students whose exam for THIS semester is ≤10 days away,
      // overdue, or manually marked "Due" — same rule as Upcoming Exam Report ──
      const semMatch = test.selectedSemesters?.[0]?.match(/\d+/);
      const semesterNumber = semMatch ? parseInt(semMatch[0]) : 1;
      const examIndex = semesterNumber - 1;
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      eligibleStudents = eligibleStudents.filter(s => {
                if (!s.admissionDate) return false;

        // Read months, fees and start date from the course this test belongs to
        const isPrimary = s.courseCode?._id?.toString() === targetCourseId;
        const ac = isPrimary ? null : (s.additionalCourses || []).find(
          c => c.isActive && c.courseId?.toString() === targetCourseId
        );
        const feeSchedule = (isPrimary ? s.feeSchedule : ac?.feeSchedule) || [];
        const startDate = ac?.startDate || s.admissionDate;

        const examMonths = isPrimary
          ? (s.courseCode.examMonths || '')
              .split(',')
              .map(m => parseInt(m.trim()))
              .filter(m => !isNaN(m))
          : feeSchedule
              .filter(f => f.isExamMonth)
              .map(f => f.monthNumber)
              .sort((a, b) => a - b);

        if ((isPrimary ? s.primaryCourseStatus : ac?.status) === 'discontinued') return false;

        const monthNum = examMonths[examIndex];
        if (!monthNum) return false;

        // Last day of the exam month, same rule as Upcoming Exam Report
        const dueDate = feeSchedule.find(f => f.monthNumber === monthNum)?.dueDate;
        const base = new Date(dueDate || startDate);
        const offset = dueDate ? 0 : monthNum - 1;
        let examDate = new Date(base.getFullYear(), base.getMonth() + offset + 1, 0);

        // A manually changed exam date wins
        const dueKey = `${targetCourseId}_${semesterNumber}`;
        const override = (s.manualExamDateOverrides || []).find(o => o.key === dueKey);
        if (override) examDate = new Date(override.examDate);
        examDate.setHours(0, 0, 0, 0);

        const daysLeft = Math.round((examDate - today) / (1000 * 60 * 60 * 24));
        const isOverdue = daysLeft <= 0;
        const isManuallyDue = (s.manuallyDueExamKeys || []).includes(dueKey);
        const isDueOrSoon = daysLeft <= 10 || isOverdue || isManuallyDue;

        // ── Exam fee for this exam's month must be paid ──
        const feeEntry = feeSchedule.find(f => f.monthNumber === monthNum);
        const examFeeAmount = feeEntry?.examFee || 0;
        const examFeePaid = feeEntry
          ? (feeEntry.examPaid || 0) >= examFeeAmount && examFeeAmount > 0
          : false;

        return isDueOrSoon && examFeePaid;
      });
    }

    // Days left until this test's scheduled date
    const eligibleIds = eligibleStudents.map(s => s._id.toString());

    const submissions = await TestSubmission.find({ testId: test._id })
      .select('studentId submittedAt marksObtained maxMarks percentage isPassed')
      .lean();

    const attemptedMap = {};
    submissions.forEach(s => { attemptedMap[s.studentId.toString()] = s; });

    const attemptedEligibleCount = eligibleIds.filter(id => attemptedMap[id]).length;
    const activatedSet = new Set((test.activatedStudentIds || []).map(id => id.toString()));

    res.json({
      success: true,
      data: {
        test: {
          _id: test._id,
          testName: test.testName,
          examMode: test.examMode,
          courseName: test.courseName || test.courseId?.courseFullName,
          scheduledDate: test.scheduledDate,
          status: test.status,
          maxMarks: test.maxMarks
        },
        summary: {
          totalEligible: eligibleStudents.length,
          totalAttempted: attemptedEligibleCount,
          notAttemptedCount: eligibleStudents.length - attemptedEligibleCount,
          attemptPercentage: eligibleStudents.length > 0
            ? Math.round((attemptedEligibleCount / eligibleStudents.length) * 100)
            : 0
        },
        students: eligibleStudents.map(s => {
          const sub = attemptedMap[s._id.toString()];

          // Resolve this student's course short name via the plain ObjectId map
          let courseShortName = null;
          if (test.examMode === 'regular') {
            const batchForStudent = studentToBatch?.get(s._id.toString());
            const cid = batchForStudent
              ? exports.resolveStudentCourseIdForBatch(s, batchForStudent)
              : (s.courseCode ? s.courseCode.toString() : null);
            courseShortName = cid ? courseShortNameMap[cid] : null;
          } else {
            const matchedAdditional = (s.additionalCourses || []).find(
              ac => ac.isActive && ac.courseId
            );
            if (matchedAdditional) {
              courseShortName = courseShortNameMap[matchedAdditional.courseId.toString()] || null;
            } else {
              courseShortName = s.courseCode?.courseShortName || null;
            }
          }

          return {
            _id: s._id,
            studentId: s.studentId,
            fullName: s.fullName,
            courseShortName,
            attempted: !!sub,
            activated: activatedSet.has(s._id.toString()),
            marksObtained: sub?.marksObtained ?? null,
            maxMarks: sub?.maxMarks ?? null,
            percentage: sub?.percentage ?? null,
            submittedAt: sub?.submittedAt ?? null
          };
        })
      }
    });

  } catch (error) {
    console.error('Get test eligibility report error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// @desc    Toggle a student's manual activation for a semester-mode test
// @route   PUT /api/exam/tests/:id/activate-student/:studentId
// @access  Private (Admin/Faculty)
exports.toggleStudentActivation = async (req, res) => {
  try {
    const { id, studentId } = req.params;
    const { activate } = req.body; // true | false

    const test = await Test.findById(id);
    if (!test) {
      return res.status(404).json({ success: false, message: 'Test not found' });
    }
    if (test.examMode !== 'semester') {
      return res.status(400).json({ success: false, message: 'Manual activation only applies to Semester-mode exams' });
    }

    const alreadyActive = (test.activatedStudentIds || []).some(sid => sid.toString() === studentId);

    if (activate && !alreadyActive) {
      test.activatedStudentIds.push(studentId);
    } else if (!activate && alreadyActive) {
      test.activatedStudentIds = test.activatedStudentIds.filter(sid => sid.toString() !== studentId);
    }

    await test.save();

    res.json({
      success: true,
      message: activate ? 'Student activated for this exam' : 'Student deactivated',
      data: { studentId, activated: activate }
    });
  } catch (error) {
    console.error('Toggle student activation error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// @desc    Toggle a student's manual "Due" status for a test (controls eligibility visibility)
// @route   PUT /api/exam/tests/:id/mark-due/:studentId
// @access  Private (Admin/Faculty)
exports.toggleStudentDueStatus = async (req, res) => {
  try {
    const { id, studentId } = req.params;
    const { markDue } = req.body; // true | false

    const test = await Test.findById(id);
    if (!test) {
      return res.status(404).json({ success: false, message: 'Test not found' });
    }

    const alreadyDue = (test.manuallyDueStudentIds || []).some(sid => sid.toString() === studentId);

    if (markDue && !alreadyDue) {
      test.manuallyDueStudentIds.push(studentId);
    } else if (!markDue && alreadyDue) {
      test.manuallyDueStudentIds = test.manuallyDueStudentIds.filter(sid => sid.toString() !== studentId);
    }

    await test.save();

    res.json({
      success: true,
      message: markDue ? 'Student marked as Due for this exam' : 'Due status removed',
      data: { studentId, manuallyDue: markDue }
    });
  } catch (error) {
    console.error('Toggle student due status error:', error);
    res.status(500).json({ success: false, message: 'Server error', error: error.message });
  }
};

// ── Auto-archive regular-mode tests 7+ days after creation ──
// Soft delete only — same as manual delete, results/history stay intact.
exports.autoArchiveOldRegularTests = async () => {
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const result = await Test.updateMany(
      {
        examMode: 'regular',
        isArchived: { $ne: true },
        createdAt: { $lte: sevenDaysAgo }
      },
      {
        $set: { isArchived: true, archivedAt: new Date() }
      }
    );

    if (result.modifiedCount > 0) {
      console.log(`🗄️  Auto-archived ${result.modifiedCount} regular test(s) older than 7 days`);
    }
  } catch (error) {
    console.error('Auto-archive tests error:', error);
  }
};

exports.resolveRegularExamContext = resolveRegularExamContext;
exports.resolveStudentCourseIdForBatch = resolveStudentCourseIdForBatch;