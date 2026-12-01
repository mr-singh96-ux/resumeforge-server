import jwt from 'jsonwebtoken';
import User from '../models/User.js';

const protect = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  // ❌ No token
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Unauthorized - No Token' });
  }

  try {
    // ✅ Extract token and verify
    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // ✅ Attach user object (without password) to request
    const user = await User.findById(decoded.userId).select('-password');
    if (!user) {
      return res.status(401).json({ message: 'Unauthorized - Invalid User' });
    }
    req.userId = decoded.userId;
    req.user = user; // includes role, name, email, etc.
    next();
  } catch (error) {
    console.log('AUTH ERROR:', error.message);
    return res.status(401).json({ message: 'Unauthorized - Invalid Token' });
  }
};

export default protect;