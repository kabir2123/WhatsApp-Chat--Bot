const { pipeline } = require('@xenova/transformers');
const ffmpeg = require('fluent-ffmpeg');
const fs = require('fs');

async function testWhisper() {
  console.log("🔍 Testing Local Whisper Setup...\n");
  
  try {
    // Test Whisper initialization
    console.log("🧪 Initializing Whisper...");
    const whisper = await pipeline('automatic-speech-recognition', 'Xenova/whisper-tiny');
    
    console.log("✅ Whisper initialized successfully");
    
    // Test ffmpeg availability
    console.log("🧪 Testing ffmpeg...");
    ffmpeg.getAvailableFormats((err, formats) => {
      if (err) {
        console.log("❌ ffmpeg not available:", err.message);
        console.log("💡 Please install ffmpeg:");
        console.log("   Windows: Download from https://ffmpeg.org/download.html");
        console.log("   Or use: winget install ffmpeg");
      } else {
        console.log("✅ ffmpeg is available");
      }
    });
    
    console.log("\n📊 Test Results:");
    console.log("Whisper: ✅ Ready");
    console.log("ffmpeg: Checking...");
    
    console.log("\n🎯 Your bot is ready for local audio transcription!");
    console.log("💡 No API keys or internet required for transcription");
    console.log("💡 Completely free and works offline");
    
  } catch (error) {
    console.log("❌ Whisper test failed:", error.message);
    console.log("\n💡 Troubleshooting:");
    console.log("1. Make sure you have enough disk space");
    console.log("2. Check your internet connection (for initial model download)");
    console.log("3. The model will be downloaded automatically on first use");
  }
}

testWhisper(); 