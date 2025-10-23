const { GoogleGenerativeAI } = require('@google/generative-ai');
require('dotenv').config();

async function testGemini() {
  console.log("Testing Gemini API...");
  console.log("API Key:", process.env.GEMINI_API_KEY);
  
  try {
    const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
    const model = genAI.getGenerativeModel({ model: 'gemini-1.5-flash' });
    const result = await model.generateContent("Say hello!");
    const response = await result.response;
    console.log("✅ Gemini Response:", response.text());
  } catch (error) {
    console.error("❌ Gemini API Error:", error.message);
    console.error("Full error:", error);
  }
}

testGemini(); 