const express = require('express');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const { v4: uuidv4 } = require('uuid');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || 'distribute-secret-2024';
const DATA_FILE = path.join(__dirname, 'data.json');
const UPLOADS_DIR = path.join(__dirname, 'uploads');

// ===== Default config =====
const DEFAULT_CONFIG = {
  siteTitle: { zh: '专属内容分配系统', en: 'Exclusive Content Distribution' },
  loadingText: { zh: '正在为你分配专属内容...', en: 'Assigning your exclusive content...' },
  emptyTitle: { zh: '内容已全部分配完毕', en: 'All Content Distributed' },
  emptyDesc: { zh: '所有专属内容都已被领取', en: 'All exclusive content has been claimed' },
  errorTitle: { zh: '加载失败', en: 'Loading Failed' },
  errorDesc: { zh: '请稍后刷新重试', en: 'Please refresh and try again' },
  assignedLabel: { zh: '分配时间', en: 'Assigned at' },
  userLabel: { zh: '用户', en: 'User' },
  imgFailTitle: { zh: '图片加载失败', en: 'Image Load Failed' },
  imgFailDesc: { zh: '请联系管理员', en: 'Please contact admin' },
  videoLinkText: { zh: '点击查看视频', en: 'Click to view video' },
  allAssignedBadge: { zh: '已分配', en: 'Assigned' },
  unassignedBadge: { zh: '待分配', en: 'Available' }
};

// ===== Init =====
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(DATA_FILE)) {
  fs.writeFileSync(DATA_FILE, JSON.stringify({ items: [], config: DEFAULT_CONFIG }, null, 2));
}

// ===== Middleware =====
app.use(cookieParser());
app.use(express.json({ limit: '50mb' }));

// CORS - echo origin back (required for credentials:include)
app.use(function(req, res, next) {
  var origin = req.headers.origin || '*';
  res.header('Access-Control-Allow-Origin', origin);
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.header('Access-Control-Allow-Credentials', 'true');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.static(path.join(__dirname, 'public')));
app.use('/uploads', express.static(UPLOADS_DIR));

// ===== File upload config =====
const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOADS_DIR),
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${uuidv4()}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 200 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/') || file.mimetype.startsWith('video/')) {
      cb(null, true);
    } else {
      cb(new Error('Only image and video files are supported'));
    }
  }
});

// ===== Data read/write =====
function readData() {
  try {
    const data = JSON.parse(fs.readFileSync(DATA_FILE, 'utf-8'));
    if (!data.items) data.items = [];
    if (!data.config) data.config = DEFAULT_CONFIG;
    return data;
  } catch {
    return { items: [], config: DEFAULT_CONFIG };
  }
}
function writeData(data) {
  fs.writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

// ===== Admin auth =====
function adminAuth(req, res, next) {
  const auth = req.headers.authorization;
  if (auth === `Bearer ${ADMIN_TOKEN}`) {
    next();
  } else {
    res.status(401).json({ error: 'Unauthorized' });
  }
}

// ===== User API =====

// Auto-assign / get assigned content
app.get('/api/assign', (req, res) => {
  let userId = req.cookies.visitor_id;
  if (!userId) {
    userId = uuidv4();
  }

  const data = readData();

  // Check if user already has an assigned item
  let assignedItem = data.items.find(item => item.assignedTo === userId);

  // If not assigned, find an unassigned item
  if (!assignedItem) {
    const unassigned = data.items.find(item => !item.assignedTo);
    if (unassigned) {
      unassigned.assignedTo = userId;
      unassigned.assignedAt = new Date().toISOString();
      writeData(data);
      assignedItem = unassigned;
    }
  }

  // Set cookie (1 year)
  res.cookie('visitor_id', userId, {
    maxAge: 365 * 24 * 60 * 60 * 1000,
    httpOnly: true,
    sameSite: 'none',
    secure: true
  });

  if (assignedItem) {
    res.json({
      type: assignedItem.type,
      content: assignedItem.content,
      description: assignedItem.description || '',
      userId: userId,
      assignedAt: assignedItem.assignedAt,
      config: data.config || {}
    });
  } else {
    res.json({
      type: 'empty',
      content: '',
      userId: userId,
      config: data.config || {}
    });
  }
});

// ===== Admin API =====

// Login
app.post('/api/admin/login', (req, res) => {
  const { password } = req.body;
  if (password === ADMIN_PASSWORD) {
    res.json({ token: ADMIN_TOKEN });
  } else {
    res.status(401).json({ error: 'Wrong password' });
  }
});

// Get all items and stats
app.get('/api/admin/items', adminAuth, (req, res) => {
  const data = readData();
  res.json({
    items: data.items,
    stats: {
      total: data.items.length,
      assigned: data.items.filter(i => i.assignedTo).length,
      remaining: data.items.filter(i => !i.assignedTo).length
    }
  });
});

// Add single item (supports file upload)
app.post('/api/admin/items', adminAuth, upload.single('file'), (req, res) => {
  const { type, content, description } = req.body;
  const data = readData();

  let itemContent = content || '';
  if (req.file) {
    itemContent = `/uploads/${req.file.filename}`;
  }

  if (!itemContent) {
    return res.status(400).json({ error: 'Content is required' });
  }

  const newItem = {
    id: uuidv4(),
    type: type || 'text',
    content: itemContent,
    description: description || '',
    assignedTo: null,
    assignedAt: null,
    createdAt: new Date().toISOString()
  };

  data.items.push(newItem);
  writeData(data);
  res.json({ success: true, item: newItem });
});

// Batch add text items
app.post('/api/admin/items/batch', adminAuth, (req, res) => {
  const { items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Items array is required' });
  }

  const data = readData();
  let added = 0;
  items.forEach(text => {
    if (text && text.trim()) {
      data.items.push({
        id: uuidv4(),
        type: 'text',
        content: text.trim(),
        description: '',
        assignedTo: null,
        assignedAt: null,
        createdAt: new Date().toISOString()
      });
      added++;
    }
  });

  writeData(data);
  res.json({ success: true, added: added });
});

// Delete item
app.delete('/api/admin/items/:id', adminAuth, (req, res) => {
  const data = readData();
  const item = data.items.find(i => i.id === req.params.id);

  // Delete uploaded file
  if (item && item.content && item.content.startsWith('/uploads/')) {
    const filePath = path.join(__dirname, item.content);
    if (fs.existsSync(filePath)) {
      fs.unlinkSync(filePath);
    }
  }

  data.items = data.items.filter(i => i.id !== req.params.id);
  writeData(data);
  res.json({ success: true });
});

// Reset all assignments
app.post('/api/admin/reset', adminAuth, (req, res) => {
  const data = readData();
  data.items.forEach(item => {
    item.assignedTo = null;
    item.assignedAt = null;
  });
  writeData(data);
  res.json({ success: true });
});

// Get config
app.get('/api/admin/config', adminAuth, (req, res) => {
  const data = readData();
  res.json({ config: data.config || {} });
});

// Update config
app.put('/api/admin/config', adminAuth, (req, res) => {
  const data = readData();
  data.config = req.body.config || data.config || {};
  writeData(data);
  res.json({ success: true, config: data.config });
});

// SPA fallback - serve index.html for all non-API routes
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'Not found' });
  }
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ===== Start =====
app.listen(PORT, () => {
  console.log('========================================');
  console.log('  Content Distribution System');
  console.log('  User page: http://localhost:' + PORT);
  console.log('  Admin page: http://localhost:' + PORT + '/#/admin');
  console.log('  Admin password: ' + ADMIN_PASSWORD);
  console.log('========================================');
});
