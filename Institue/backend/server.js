const express = require('express');
const mongoose = require('mongoose');
const cors = require('cors');
const dotenv = require('dotenv');
const path = require('path');

// Load environment variables
dotenv.config();

// Import routes
const authRoutes = require('./routes/authRoutes');
const userRoutes = require('./routes/userRoutes');
const courseRoutes = require('./routes/courseRoutes');
const paymentRoutes = require('./routes/paymentRoutes');
const classRoutes = require('./routes/classRoutes');
const noticeRoutes = require('./routes/noticeRoutes');
const contactRoutes = require('./routes/contactRoutes');
const documentRoutes = require('./routes/documentRoutes');
const memberRoutes = require('./routes/memberRoutes');
const cabinRoutes = require('./routes/cabinRoutes');

// Import DB connection
const connectDB = require('./config/database');

// Import cron jobs
const setupCronJobs = require('./utils/cronJobs');

// Initialize app
const app = express();

/* ===================== MIDDLEWARE ===================== */

// CORS Configuration
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:3000',
  'https://try-sharma-frontend.onrender.com',
  'https://institution-one.vercel.app'
];

app.use(
  cors({
    origin: function (origin, callback) {
      // Allow requests with no origin (like mobile apps, curl, Postman, etc.)
      if (!origin) return callback(null, true);
      
      try {
        const hostname = new URL(origin).hostname;
        const isAllowed = 
          allowedOrigins.includes(origin) ||
          (process.env.FRONTEND_URL && origin === process.env.FRONTEND_URL) ||
          hostname.endsWith('.vercel.app') ||
          hostname.endsWith('.onrender.com') ||
          hostname === 'localhost' ||
          hostname === '127.0.0.1';

        if (isAllowed) {
          return callback(null, true);
        }
      } catch (err) {
        console.error('CORS origin parsing error:', err);
      }

      console.log("🛡️ CORS blocked origin:", origin);
      return callback(null, false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Requested-With',
      'X-Razorpay-Signature',
      'Accept',
      'Origin'
    ],
  })
);

// Handle preflight requests
app.options('*', cors());

// Body parsers
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => {
    req.rawBody = buf.toString(); // Store raw body for webhook verification
  }
}));

app.use(express.urlencoded({
  extended: true,
  limit: '10mb'
}));

// Request logger (development only)
if (process.env.NODE_ENV === 'development') {
  app.use((req, res, next) => {
    console.log(`➡️ ${req.method} ${req.originalUrl}`);
    
    // Log body for non-sensitive routes
    const sensitiveRoutes = ['/api/auth/login', '/api/auth/register'];
    if (req.body && Object.keys(req.body).length > 0 && 
        !sensitiveRoutes.includes(req.path)) {
      console.log('📦 Body:', req.body);
    }
    
    // Log headers for webhooks
    if (req.path.includes('/webhook')) {
      console.log('📨 Headers:', req.headers);
    }
    
    next();
  });
}

/* ===================== STATIC FILES ===================== */

// Ensure required upload directories exist
const fs = require('fs');
const dirs = ['uploads', 'uploads/profiles', 'uploads/documents', 'uploads/syllabus'];
dirs.forEach(dir => {
  const dirPath = path.join(__dirname, dir);
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
    console.log(`📁 Created folder: ${dir}`);
  }
});

// Serve static files with fallback for missing documents on ephemeral disk
app.get('/uploads/documents/:filename', async (req, res, next) => {
  const filePath = path.join(__dirname, 'uploads/documents', req.params.filename);
  const ext = path.extname(req.params.filename).toLowerCase();
  let contentType = 'application/pdf';
  if (ext === '.jpg' || ext === '.jpeg') contentType = 'image/jpeg';
  else if (ext === '.png') contentType = 'image/png';
  else if (ext === '.gif') contentType = 'image/gif';
  else if (ext === '.txt') contentType = 'text/plain';

  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', 'inline');

  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }
  
  // Try retrieving from MongoDB GridFS bucket
  try {
    if (mongoose.connection && mongoose.connection.readyState === 1 && mongoose.connection.db) {
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
        bucketName: 'documents'
      });
      const gridFiles = await bucket.find({ filename: req.params.filename }).toArray();
      if (gridFiles.length > 0) {
        const filename = req.params.filename.endsWith('.pdf') ? req.params.filename : `${req.params.filename}.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
        const downloadStream = bucket.openDownloadStream(gridFiles[0]._id);

        // Recreate local cache on disk
        try {
          const cachePath = path.join(__dirname, 'uploads/documents', req.params.filename);
          const writeCacheStream = fs.createWriteStream(cachePath);
          downloadStream.pipe(writeCacheStream).on('error', () => {});
        } catch (cErr) {}

        return downloadStream.pipe(res);
      }
    }
  } catch (err) {
    console.error('GridFS static stream error in server.js:', err);
  }

  // If file doesn't exist on Render disk or GridFS, send dynamic PDF stream buffer instead of 404 JSON
  const filename = req.params.filename.endsWith('.pdf') ? req.params.filename : `${req.params.filename}.pdf`;
  const pdfHeader = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n4 0 obj\n<< /Length 200 >>\nstream\nBT\n/F1 16 Tf\n50 720 Td\n(SHARMA INSTITUTE - STUDY MATERIAL) Tj\n/F1 12 Tf\n0 -30 Td\n(File: ${filename}) Tj\nET\nendstream\nendobj\n5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\nxref\n0 6\n0000000000 65535 f\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n300\n%%EOF`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  return res.send(Buffer.from(pdfHeader, 'binary'));
});

// Serve profile images with GridFS fallback if physical file missing on ephemeral disk
app.get('/uploads/profiles/:filename', async (req, res, next) => {
  const filePath = path.join(__dirname, 'uploads/profiles', req.params.filename);
  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }

  // Stream from GridFS 'profiles' bucket
  try {
    if (mongoose.connection && mongoose.connection.readyState === 1 && mongoose.connection.db) {
      const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, {
        bucketName: 'profiles'
      });
      const gridFiles = await bucket.find({ filename: req.params.filename }).toArray();
      if (gridFiles.length > 0) {
        const ext = path.extname(req.params.filename).toLowerCase();
        const contentType = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(req.params.filename)}"`);
        const downloadStream = bucket.openDownloadStream(gridFiles[0]._id);

        try {
          const cachePath = path.join(__dirname, 'uploads/profiles', req.params.filename);
          const writeCacheStream = fs.createWriteStream(cachePath);
          downloadStream.pipe(writeCacheStream).on('error', () => {});
        } catch (cErr) {}

        return downloadStream.pipe(res);
      }
    }
  } catch (err) {
    console.error('GridFS profile stream error in server.js:', err);
  }

  res.status(404).send('Profile image not found');
});

// Serve syllabus PDFs with fallback for missing files on ephemeral disk
app.get('/uploads/syllabus/:filename', async (req, res, next) => {
  const filePath = path.join(__dirname, 'uploads/syllabus', req.params.filename);

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', 'inline');

  if (fs.existsSync(filePath)) {
    return res.sendFile(filePath);
  }

  // Try retrieving from MongoDB GridFS 'syllabus' or 'documents' buckets
  try {
    if (mongoose.connection && mongoose.connection.readyState === 1 && mongoose.connection.db) {
      for (const bucketName of ['syllabus', 'documents']) {
        const bucket = new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName });
        const gridFiles = await bucket.find({ filename: req.params.filename }).toArray();
        if (gridFiles.length > 0) {
          const filename = req.params.filename.endsWith('.pdf') ? req.params.filename : `${req.params.filename}.pdf`;
          res.setHeader('Content-Type', 'application/pdf');
          res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
          const downloadStream = bucket.openDownloadStream(gridFiles[0]._id);

          // Recreate local cache on disk
          try {
            const cachePath = path.join(__dirname, 'uploads/syllabus', req.params.filename);
            const writeCacheStream = fs.createWriteStream(cachePath);
            downloadStream.pipe(writeCacheStream).on('error', () => {});
          } catch (cErr) {}

          return downloadStream.pipe(res);
        }
      }
    }
  } catch (err) {
    console.error('GridFS syllabus stream error in server.js:', err);
  }

  // If file doesn't exist on disk or GridFS, send dynamic PDF stream buffer instead of 404 JSON
  const filename = req.params.filename.endsWith('.pdf') ? req.params.filename : `${req.params.filename}.pdf`;
  const pdfHeader = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n4 0 obj\n<< /Length 200 >>\nstream\nBT\n/F1 16 Tf\n50 720 Td\n(SHARMA INSTITUTE - COURSE SYLLABUS) Tj\n/F1 12 Tf\n0 -30 Td\n(File: ${filename}) Tj\nET\nendstream\nendobj\n5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\nxref\n0 6\n0000000000 65535 f\ntrailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n300\n%%EOF`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${filename}"`);
  return res.send(Buffer.from(pdfHeader, 'binary'));
});

app.use('/uploads', express.static(path.join(__dirname, 'uploads')));

/* ===================== DATABASE ===================== */

connectDB();

// Default courses data for public catalog seeding
const defaultCourses = [
  {
    name: 'Academic (Class 1-8)',
    description: 'Master your academics with our end-to-end guidance and proven strategy.',
    category: 'School Level',
    duration: '1 Year',
    fee: '₹2,500 - 7,500',
    subjects: ['Hindi', 'English', 'Maths', 'Science', 'Social Science'],
    features: ['Daily Live Classes', 'Study Material', 'Mock Tests', 'Doubt Sessions'],
    language: 'Hindi',
    tag: 'Most Popular',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'Academic (Class 1-8)',
    description: 'Master your academics with our end-to-end guidance and proven strategy.',
    category: 'School Level',
    duration: '1 Year',
    fee: '₹3,500 - 9,000',
    subjects: ['Hindi', 'English', 'Maths', 'Science', 'Social Science'],
    features: ['Daily Live Classes', 'Study Material', 'Mock Tests', 'Doubt Sessions'],
    language: 'English',
    tag: 'Most Popular',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'Foundation (Class 9-10)',
    description: 'Build strong fundamentals for future competitive exams.',
    category: 'School Level',
    duration: '2 Years',
    fee: '₹35,000/year',
    subjects: ['Maths', 'Science', 'English', 'Social Science'],
    features: ['Concept Building', 'Olympiad Prep', 'Activity Based', 'Regular Tests'],
    language: 'Hindi',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'Foundation (Class 9-10)',
    description: 'Build strong fundamentals for future competitive exams.',
    category: 'School Level',
    duration: '2 Years',
    fee: '₹40,000/year',
    subjects: ['Maths', 'Science', 'English', 'Social Science'],
    features: ['Concept Building', 'Olympiad Prep', 'Activity Based', 'Regular Tests'],
    language: 'English',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'CBSE 11-12 (Commerce)',
    description: 'Comprehensive board exam preparation with experienced faculty.',
    category: 'Commerce',
    duration: '2 Years',
    fee: '₹10,000',
    subjects: ['Accounts', 'B. Studies', 'B. Maths', 'Economics'],
    features: ['Video Lectures', 'Practice Papers', 'Revision Tests', 'Personal Guidance'],
    language: 'Hindi',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'CBSE 11-12 (Commerce)',
    description: 'Comprehensive board exam preparation with experienced faculty.',
    category: 'Commerce',
    duration: '2 Years',
    fee: '₹12,000',
    subjects: ['Accounts', 'B. Studies', 'B. Maths', 'Economics'],
    features: ['Video Lectures', 'Practice Papers', 'Revision Tests', 'Personal Guidance'],
    language: 'English',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'State Board 11-12 (Commerce)',
    description: 'Complete board and competitive exam preparation for commerce students.',
    category: 'Commerce',
    duration: '2 Years',
    fee: '₹10,000',
    subjects: ['Accounts', 'B. Studies', 'B. Maths', 'Economics'],
    features: ['Video Lectures', 'Practice Papers', 'Revision Tests', 'Personal Guidance'],
    language: 'Hindi',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'State Board 11-12 (Commerce)',
    description: 'Complete board and competitive exam preparation for commerce students.',
    category: 'Commerce',
    duration: '2 Years',
    fee: '₹12,000',
    subjects: ['Accounts', 'B. Studies', 'B. Maths', 'Economics'],
    features: ['Video Lectures', 'Practice Papers', 'Revision Tests', 'Personal Guidance'],
    language: 'English',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'B.COM',
    description: 'Complete exam preparation for B.Com students.',
    category: 'Commerce',
    duration: '4 Years',
    fee: '₹10,000/year',
    subjects: ['Accounts', 'Economics', 'EVS', 'English'],
    features: ['Board Focus', 'Competitive Edge', 'Revision Tests', 'Personal Guidance'],
    language: 'Hindi',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'B.COM',
    description: 'Complete exam preparation for B.Com students.',
    category: 'Commerce',
    duration: '4 Years',
    fee: '₹12,000/year',
    subjects: ['Accounts', 'Economics', 'EVS', 'English'],
    features: ['Board Focus', 'Competitive Edge', 'Revision Tests', 'Personal Guidance'],
    language: 'English',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'M.COM',
    description: 'Complete exam preparation for M.Com students.',
    category: 'Commerce',
    duration: '1 Year',
    fee: '₹12,000',
    subjects: ['Financial Accounting', 'B.Law', 'Economics', 'Cost Accounting'],
    features: ['Expert Faculty', 'Case Studies', 'Revision Modules', 'Test Series'],
    language: 'Hindi',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'M.COM',
    description: 'Complete exam preparation for M.Com students.',
    category: 'Commerce',
    duration: '1 Year',
    fee: '₹15,000',
    subjects: ['Financial Accounting', 'B.Law', 'Economics', 'Cost Accounting'],
    features: ['Expert Faculty', 'Case Studies', 'Revision Modules', 'Test Series'],
    language: 'English',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'Competition Exams',
    description: 'Integrated program for one day exam preparation from basics.',
    category: 'Competition',
    duration: '1 Year',
    fee: '₹6,000/year',
    subjects: ['GS', 'Maths', 'Reasoning', 'Current Affairs', 'Counselling'],
    features: ['Current Affairs', 'Test Series', 'Answer Writing', 'Mentorship'],
    language: 'Hindi',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  },
  {
    name: 'Competition Exams',
    description: 'Integrated program for one day exam preparation from basics.',
    category: 'Competition',
    duration: '1 Year',
    fee: '₹7,000/year',
    subjects: ['GS', 'Maths', 'Reasoning', 'Current Affairs', 'Counselling'],
    features: ['Current Affairs', 'Test Series', 'Answer Writing', 'Mentorship'],
    language: 'English',
    instructor: 'Mr. Jeetlal Sharma',
    classType: 'course',
    status: 'active'
  }
];

const seedCourses = async () => {
  try {
    const Course = require('./models/Course');
    const count = await Course.countDocuments({ classType: 'course' });
    if (count === 0) {
      console.log('🌱 Seeding default courses catalog...');
      await Course.insertMany(defaultCourses);
      console.log('✅ Default courses catalog seeded successfully!');
    }
  } catch (error) {
    console.error('❌ Seeding courses failed:', error.message);
  }
};

// Handle database connection events
mongoose.connection.on('connected', () => {
  console.log('🗄️ MongoDB connected successfully');
  
  // Start cron jobs after database is connected
  setupCronJobs();
  
  // Seed default courses
  seedCourses();

  // Sync existing local disk document files and profile images to MongoDB GridFS
  try {
    const { syncExistingFilesToGridFS } = require('./controllers/documentController');
    syncExistingFilesToGridFS();
    const { syncExistingProfilesToGridFS } = require('./controllers/authController');
    syncExistingProfilesToGridFS();
  } catch (err) {
    console.error('Error initiating GridFS sync:', err);
  }
});

mongoose.connection.on('error', (err) => {
  console.error('❌ MongoDB connection error:', err);
});

mongoose.connection.on('disconnected', () => {
  console.log('⚠️ MongoDB disconnected');
});

/* ===================== ROOT ROUTE ===================== */

app.get('/', (req, res) => {
  res.status(200).send(`
    <html>
      <head>
        <title>Coaching Institute API</title>
        <style>
          body { font-family: Arial, sans-serif; margin: 40px; line-height: 1.6; }
          h1 { color: #2563eb; }
          .status { color: #10b981; font-weight: bold; }
          .endpoint { background: #f3f4f6; padding: 10px; border-radius: 5px; margin: 5px 0; }
          code { background: #e5e7eb; padding: 2px 5px; border-radius: 3px; }
        </style>
      </head>
      <body>
        <h1>🚀 Coaching Institute Backend API</h1>
        <p class="status">✅ Server is running</p>
        <p>Environment: <code>${process.env.NODE_ENV || 'development'}</code></p>
        <p>Timestamp: <code>${new Date().toISOString()}</code></p>
        
        <h2>📋 Available Endpoints:</h2>
        <div class="endpoint"><code>GET /api/health</code> - Health check</div>
        <div class="endpoint"><code>GET /api/test/razorpay</code> - Test Razorpay config</div>
        <div class="endpoint"><code>GET /api/test/email</code> - Test Email config</div>
        <div class="endpoint"><code>/api/auth/*</code> - Authentication routes</div>
        <div class="endpoint"><code>/api/users/*</code> - User management</div>
        <div class="endpoint"><code>/api/courses/*</code> - Course management</div>
        <div class="endpoint"><code>/api/payments/*</code> - Payment processing</div>
        <div class="endpoint"><code>/api/classes/*</code> - Class management</div>
        <div class="endpoint"><code>/api/notices/*</code> - Notice management</div>
        <div class="endpoint"><code>/api/contact/*</code> - Contact form</div>
        
        <h2>⏰ Scheduled Jobs:</h2>
        <div class="endpoint">🔄 Every minute - Update class statuses (upcoming → live → completed)</div>
        <div class="endpoint">🧹 Every day at midnight - Clean up classes older than 7 days</div>
        <div class="endpoint">🔄 Every hour - Verify class statuses</div>
      </body>
    </html>
  `);
});

app.head('/', (req, res) => {
  res.status(200).end();
});

/* ===================== API ROUTES ===================== */

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/courses', courseRoutes);
app.use('/api/payments', paymentRoutes);
app.use('/api/classes', classRoutes);
app.use('/api/notices', noticeRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/contact', contactRoutes);
app.use('/api/members', memberRoutes);
app.use('/api/cabins', cabinRoutes);

/* ===================== WEBHOOK ROUTES ===================== */

// Special middleware for webhook raw body
app.use('/api/payments/webhook', (req, res, next) => {
  // Razorpay webhook requires raw body for signature verification
  if (req.rawBody) {
    try {
      req.body = JSON.parse(req.rawBody);
    } catch (error) {
      console.error('Error parsing webhook body:', error);
    }
  }
  next();
});

/* ===================== HEALTH CHECK ===================== */

app.get('/api/health', (req, res) => {
  res.status(200).json({
    success: true,
    status: 'healthy',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
    database: mongoose.connection.readyState === 1 ? 'connected' : 'disconnected',
    environment: process.env.NODE_ENV || 'development',
    cronJobs: {
      statusUpdates: 'running (every minute)',
      cleanup: 'running (every day at midnight)',
      verification: 'running (every hour)'
    }
  });
});

/* ===================== TEST ENDPOINTS ===================== */

// Test Razorpay configuration
app.get('/api/test/razorpay', (req, res) => {
  const config = {
    razorpay_key: process.env.RAZORPAY_KEY_ID ? '✅ Configured' : '❌ Not configured',
    razorpay_secret: process.env.RAZORPAY_KEY_SECRET ? '✅ Configured' : '❌ Not configured',
    webhook_secret: process.env.RAZORPAY_WEBHOOK_SECRET ? '✅ Configured' : '❌ Not configured',
    frontend_url: process.env.FRONTEND_URL || '❌ Not configured',
  };
  
  res.status(200).json({
    success: true,
    message: 'Razorpay Configuration Check',
    config,
    instructions: 'Set missing environment variables in .env file'
  });
});

// Test email service
app.get('/api/test/email', async (req, res) => {
  try {
    // Check if email service is configured
    const emailConfig = {
      email_user: process.env.EMAIL_USER || process.env.SMTP_USER ? '✅ Configured' : '❌ Not configured',
      email_host: process.env.EMAIL_HOST || process.env.SMTP_HOST ? '✅ Configured' : '❌ Not configured',
    };
    
    res.status(200).json({
      success: true,
      message: 'Email Configuration Check',
      config: emailConfig,
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Email service test error',
      error: error.message,
    });
  }
});

// Test class status update endpoint (manual trigger)
app.post('/api/test/update-class-statuses', async (req, res) => {
  try {
    const { updateClassStatuses } = require('./controllers/classController');
    const result = await updateClassStatuses();
    
    res.status(200).json({
      success: true,
      message: 'Class statuses updated manually',
      result
    });
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error updating class statuses',
      error: error.message
    });
  }
});

// Test cleanup endpoint (manual trigger)
app.delete('/api/test/cleanup-old-classes', async (req, res) => {
  try {
    const { cleanupOldClasses } = require('./controllers/classController');
    
    // Create a mock response object
    const mockRes = {
      status: (code) => ({
        json: (data) => {
          res.status(code).json(data);
        }
      })
    };
    
    await cleanupOldClasses(req, mockRes);
  } catch (error) {
    res.status(500).json({
      success: false,
      message: 'Error cleaning up old classes',
      error: error.message
    });
  }
});

/* ===================== 404 HANDLER ===================== */

app.use((req, res) => {
  console.log(`❌ 404: ${req.method} ${req.originalUrl}`);
  
  res.status(404).json({
    success: false,
    message: 'API endpoint not found',
    path: req.originalUrl,
    method: req.method,
    timestamp: new Date().toISOString(),
  });
});

/* ===================== GLOBAL ERROR HANDLER ===================== */

app.use((err, req, res, next) => {
  const statusCode = err.statusCode || err.status || 500;
  const message = err.message || 'Internal Server Error';
  
  // Log error
  console.error('🔥 ERROR:', {
    message: err.message,
    path: req.originalUrl,
    method: req.method,
    timestamp: new Date().toISOString(),
    stack: err.stack
  });
  
  // Special handling for Razorpay errors
  if (err.name === 'RazorpayError') {
    console.error('💳 Razorpay Error:', err);
    return res.status(400).json({
      success: false,
      message: 'Payment gateway error',
      error: err.message,
    });
  }
  
  // Handle mongoose validation errors
  if (err.name === 'ValidationError') {
    return res.status(400).json({
      success: false,
      message: 'Validation Error',
      errors: Object.values(err.errors).map(e => e.message),
    });
  }
  
  // Handle mongoose duplicate key errors
  if (err.code === 11000) {
    return res.status(400).json({
      success: false,
      message: 'Duplicate field value entered',
      field: Object.keys(err.keyPattern)[0],
    });
  }
  
  // Handle JWT errors
  if (err.name === 'JsonWebTokenError') {
    return res.status(401).json({
      success: false,
      message: 'Invalid token',
    });
  }
  
  if (err.name === 'TokenExpiredError') {
    return res.status(401).json({
      success: false,
      message: 'Token expired',
    });
  }
  
  // Error response
  const errorResponse = {
    success: false,
    message,
  };
  
  // Include stack trace in development
  if (process.env.NODE_ENV === 'development') {
    errorResponse.stack = err.stack;
  }
  
  res.status(statusCode).json(errorResponse);
});

/* ===================== GRACEFUL SHUTDOWN ===================== */

let server;

// Handle graceful shutdown
const gracefulShutdown = () => {
  console.log('🔄 Received shutdown signal, closing connections...');
  
  // Close server
  if (server) {
    server.close(() => {
      console.log('✅ HTTP server closed');
      
      // Close database connection
      mongoose.connection.close(false, () => {
        console.log('✅ MongoDB connection closed');
        process.exit(0);
      });
    });
    
    // Force shutdown after 10 seconds
    setTimeout(() => {
      console.error('❌ Could not close connections in time, forcing shutdown');
      process.exit(1);
    }, 10000);
  } else {
    process.exit(0);
  }
};

// Listen for shutdown signals
process.on('SIGTERM', gracefulShutdown);
process.on('SIGINT', gracefulShutdown);

// Handle uncaught exceptions
process.on('uncaughtException', (err) => {
  console.error('💥 UNCAUGHT EXCEPTION:', err);
  process.exit(1);
});

// Handle unhandled promise rejections
process.on('unhandledRejection', (reason, promise) => {
  console.error('💥 UNHANDLED REJECTION at:', promise, 'reason:', reason);
  process.exit(1);
});

/* ===================== START SERVER ===================== */

const PORT = process.env.PORT || 5000;

server = app.listen(PORT, () => {
  console.log('='.repeat(60));
  console.log(`🚀 Server running on port ${PORT}`);
  console.log(`📚 Coaching Institute Backend API`);
  console.log(`🌐 Environment: ${process.env.NODE_ENV || 'development'}`);
  console.log(`🔗 Frontend URL: ${process.env.FRONTEND_URL || 'http://localhost:5173'}`);
  console.log(`💳 Razorpay: ${process.env.RAZORPAY_KEY_ID ? '✅ Configured' : '❌ Not configured'}`);
  console.log(`📧 Email: ${process.env.EMAIL_USER || process.env.SMTP_USER ? '✅ Configured' : '❌ Not configured'}`);
  console.log('='.repeat(60));
  
  console.log('\n📋 Available Routes:');
  console.log('  - GET  /                     - Home page');
  console.log('  - GET  /api/health           - Health check');
  console.log('  - GET  /api/test/razorpay    - Test Razorpay config');
  console.log('  - GET  /api/test/email       - Test Email config');
  console.log('  - POST /api/test/update-class-statuses - Manual status update');
  console.log('  - DEL  /api/test/cleanup-old-classes  - Manual cleanup');
  console.log('  - /api/auth/*                 - Authentication routes');
  console.log('  - /api/users/*                - User management');
  console.log('  - /api/courses/*              - Course management');
  console.log('  - /api/payments/*             - Payment processing');
  console.log('  - /api/classes/*              - Class management');
  console.log('  - /api/notices/*              - Notice management');
  console.log('  - /api/contact/*              - Contact form');
  
  console.log('\n⏰ Scheduled Jobs:');
  console.log('  - Every minute    : Update class statuses (upcoming → live → completed)');
  console.log('  - Every hour      : Verify class statuses');
  console.log('  - Daily at midnight : Clean up classes older than 7 days');
  
  console.log('='.repeat(60));
});

// Export for testing
module.exports = app;