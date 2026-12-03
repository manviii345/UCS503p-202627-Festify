import dotenv from 'dotenv';
dotenv.config();

export const IS_PROD = process.env.NODE_ENV === 'production';

function loadJwtSecret(): string {
  const s = process.env.JWT_SECRET;
  if (s && s.length > 0) return s;
  if (IS_PROD) {
    throw new Error('JWT_SECRET must be set in production');
  }
  return 'dev-only-insecure-secret';
}

export const JWT_SECRET = loadJwtSecret();
