import express from "express";

import cors from "cors"; //cross origin resource sharing

import "dotenv/config";

import connectDB from "./configs/db.js";

import userRouter from "./routes/userRoutes.js";

import resumeRouter from "./routes/resumeRoutes.js";
import aiRouter from "./routes/aiRoutes.js";
import imageRouter from "./routes/imageRoutes.js";
import jobRouter from "./routes/jobRoutes.js";
const app = express();
const PORT = process.env.PORT || 3000;

// Database connection
await connectDB()

app.use(express.json())
app.use(cors())
app.use("/api/image", imageRouter);
app.get('/', (req, res)=> res.send("Server is live..."))
app.use('/api/users', userRouter)
app.use('/api/resumes', resumeRouter)
app.use('/api/ai', aiRouter)
app.use('/api/jobs', jobRouter)

app.listen(PORT, ()=>{
    console.log(`Server is running on port ${PORT}`);
    
});
