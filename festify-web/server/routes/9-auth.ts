import { Router } from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { PrismaClient } from '@prisma/client';

import { authLimiter } from '../middleware/rateLimit.js';
import { authenticateJWT, requireAdmin, AuthRequest } from '../middleware/auth.js';

const router = Router();
const prisma = new PrismaClient();
import { JWT_SECRET } from '../lib/config.js';
const SALT_ROUNDS = 12;

// ─── POST /api/auth/login ────────────────────────────────────────────────────
router.post('/login', authLimiter, async (req, res) => {
  const { username, password } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  try {
    const user = await prisma.user.findUnique({ where: { username } });

    if (!user) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const passwordMatch = await bcrypt.compare(password, user.password);
    if (!passwordMatch) {
      return res.status(401).json({ error: 'Invalid username or password' });
    }

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.json({ token, role: user.role, username: user.username });
  } catch (error) {
    console.error('Login error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /api/auth/register ─────────────────────────────────────────────────
// Students can self-register. ADMIN role creation is intentionally blocked here;
// admin accounts are provisioned only via the seed script.
router.post('/register', authLimiter, async (req, res) => {
  const { username, password, role } = req.body;

  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required' });
  }

  if (typeof username !== 'string' || username.trim().length < 3) {
    return res.status(400).json({ error: 'Username must be at least 3 characters' });
  }

  if (typeof password !== 'string' || password.length < 8) {
    return res.status(400).json({ error: 'Password must be at least 8 characters' });
  }

  // Block ADMIN self-signup — admins are provisioned via seed only
  if (role && role.toUpperCase() === 'ADMIN') {
    return res.status(403).json({ error: 'Cannot self-register as ADMIN. Contact the organizer.' });
  }

  const allowedRoles = ['STUDENT'];
  const assignedRole = (role && allowedRoles.includes(role.toUpperCase()))
    ? role.toUpperCase()
    : 'STUDENT';

  try {
    const existing = await prisma.user.findUnique({ where: { username: username.trim() } });
    if (existing) {
      return res.status(409).json({ error: 'Username already taken' });
    }

    const hashedPassword = await bcrypt.hash(password, SALT_ROUNDS);

    const user = await prisma.user.create({
      data: {
        username: username.trim(),
        password: hashedPassword,
        role: assignedRole,
      },
    });

    const token = jwt.sign(
      { id: user.id, username: user.username, role: user.role },
      JWT_SECRET,
      { expiresIn: '1d' }
    );

    res.status(201).json({ token, role: user.role, username: user.username });
  } catch (error) {
    console.error('Register error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ─── POST /api/auth/admin/create-user ───────────────────────────────────────
// Admin-only. Creates ADMIN or STUDENT accounts.
router.post('/admin/create-user', authLimiter, authenticateJWT, requireAdmin, async (req: AuthRequest, res) => {
  const { username, password, role } = req.body || {};
  if (typeof username !== 'string' || !/^[A-Za-z0-9_.-]{3,40}$/.test(username.trim())) {
    return res.status(400).json({ error: 'Username must be 3-40 characters: letters, numbers, . _ -' });
  }
  if (typeof password !== 'string' || password.length < 8 || password.length > 128) {
    return res.status(400).json({ error: 'Password must be 8-128 characters' });
  }
  const assignedRole = String(role || 'STUDENT').toUpperCase();
  if (!['ADMIN', 'STUDENT'].includes(assignedRole)) {
    return res.status(400).json({ error: 'Role must be ADMIN or STUDENT' });
  }
  try {
    const name = username.trim();
    if (await prisma.user.findUnique({ where: { username: name } })) {
      return res.status(409).json({ error: 'Username already taken' });
    }
    const hashed = await bcrypt.hash(password, SALT_ROUNDS);
    const user = await prisma.user.create({ data: { username: name, password: hashed, role: assignedRole } });
    if (assignedRole === 'ADMIN') {
      await prisma.fest.create({ data: { name: `${name}'s Fest`, ownerId: user.id } });
    }
    res.status(201).json({ id: user.id, username: user.username, role: user.role });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Internal server error' });
  }
});

export default router;
