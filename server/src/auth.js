import jwt from 'jsonwebtoken';
import { q } from './db.js';

const SECRET = process.env.JWT_SECRET || 'change-this-secret';

export const USER_FIELDS = 'id, name, email, role, title, color, active, last_seen, created_at';

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    email: u.email,
    role: u.role,
    title: u.title,
    color: u.color,
    active: u.active,
    lastSeen: u.last_seen,
    createdAt: u.created_at,
  };
}

export const signToken = (user) => jwt.sign({ id: user.id }, SECRET, { expiresIn: '30d' });

/**
 * Returns the user for a valid token, or null when the token is missing/invalid/for a removed user.
 * Database failures THROW instead of returning null, so a DB hiccup is never mistaken for "logged out".
 */
export async function userFromToken(token) {
  if (!token) return null;
  let payload;
  try {
    payload = jwt.verify(token, SECRET);
  } catch {
    return null;
  }
  const { rows } = await q(`SELECT ${USER_FIELDS} FROM users WHERE id=$1 AND active`, [payload.id]);
  return rows[0] || null;
}

export async function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  let user;
  try {
    user = await userFromToken(token);
  } catch (err) {
    console.error('[auth] database unavailable:', err.message);
    return res.status(503).json({ error: 'The server is temporarily unavailable. Please try again.' });
  }
  if (!user) return res.status(401).json({ error: 'Please sign in again.' });
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Only admins can do that.' });
  next();
}
