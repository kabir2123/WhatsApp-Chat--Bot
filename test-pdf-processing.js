const fs = require('fs');
const path = require('path');
const { GoogleGenerativeAI } = require('@google/generative-ai');
const pdfParse = require('pdf-parse'); // Add pdf-parse library
require('dotenv').config();

// Test PDF processing functionality
async function testPDFProcessing() {
  console.log('🧪 Testing PDF Processing Functionality\n');
  
  // Initialize Gemini
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  
  // Enhanced PDF text extraction function using pdf-parse
  async function extractTextFromPDF(buffer) {
    try {
      console.log("📄 Extracting text from PDF using pdf-parse...");
      
      // Use pdf-parse library for better text extraction
      const data = await pdfParse(buffer);
      
      if (data && data.text && data.text.trim().length > 0) {
        console.log(`✅ PDF text extracted successfully - Text length: ${data.text.length} characters`);
        console.log(`📊 PDF Info: ${data.numpages} pages, ${data.info ? 'has metadata' : 'no metadata'}`);
        return data.text;
      } else {
        console.log("⚠️ pdf-parse returned empty text, trying fallback methods...");
        
        // Fallback to original methods if pdf-parse fails
        const pdfString = buffer.toString('binary');
        
        // Method 1: Look for text in parentheses (common PDF text format)
        const textInParens = pdfString.match(/\([^)]*\)/g) || [];
        const extractedText1 = textInParens
          .map(match => match.replace(/[()]/g, ''))
          .filter(text => text.length > 3 && /[a-zA-Z]/.test(text))
          .join(' ');
        
        if (extractedText1.length > 200) {
          console.log(`✅ PDF text extracted (fallback method 1) - Text length: ${extractedText1.length} characters`);
          return extractedText1;
        }
        
        // Method 2: Look for text streams (BT...ET blocks)
        const textStreams = pdfString.match(/BT[\s\S]*?ET/g) || [];
        const extractedText2 = textStreams
          .map(stream => {
            const textMatches = stream.match(/\([^)]*\)/g) || [];
            return textMatches
              .map(match => match.replace(/[()]/g, ''))
              .filter(text => text.length > 2 && /[a-zA-Z0-9]/.test(text))
              .join(' ');
          })
          .filter(text => text.length > 10)
          .join(' ');
        
        if (extractedText2.length > 200) {
          console.log(`✅ PDF text extracted (fallback method 2) - Text length: ${extractedText2.length} characters`);
          return extractedText2;
        }
        
        // Method 3: Extract readable text from the entire PDF
        const readableText = pdfString
          .replace(/[^\x20-\x7E]/g, ' ') // Remove non-printable characters
          .replace(/\s+/g, ' ') // Normalize whitespace
          .replace(/[^\w\s\.\,\!\?\;\:\-\(\)]/g, '') // Keep only readable characters
          .trim();
        
        // Find the longest continuous text block
        const textBlocks = readableText.split(/\s{3,}/).filter(block => block.length > 50);
        const longestBlock = textBlocks.reduce((longest, current) => 
          current.length > longest.length ? current : longest, '');
        
        if (longestBlock.length > 200) {
          console.log(`✅ PDF text extracted (fallback method 3) - Text length: ${longestBlock.length} characters`);
          return longestBlock;
        }
        
        console.log("⚠️ No readable text content found in PDF");
        return "This PDF appears to be an image-based document or contains no extractable text. Please ensure the PDF contains selectable text content.";
      }
    } catch (error) {
      console.error("❌ PDF extraction error with pdf-parse:", error.message);
      console.log("🔄 Trying fallback extraction methods...");
      
      try {
        // Fallback to original methods
        const pdfString = buffer.toString('binary');
        
        // Method 1: Look for text in parentheses (common PDF text format)
        const textInParens = pdfString.match(/\([^)]*\)/g) || [];
        const extractedText1 = textInParens
          .map(match => match.replace(/[()]/g, ''))
          .filter(text => text.length > 3 && /[a-zA-Z]/.test(text))
          .join(' ');
        
        if (extractedText1.length > 200) {
          console.log(`✅ PDF text extracted (fallback method 1) - Text length: ${extractedText1.length} characters`);
          return extractedText1;
        }
        
        // Method 2: Look for text streams (BT...ET blocks)
        const textStreams = pdfString.match(/BT[\s\S]*?ET/g) || [];
        const extractedText2 = textStreams
          .map(stream => {
            const textMatches = stream.match(/\([^)]*\)/g) || [];
            return textMatches
              .map(match => match.replace(/[()]/g, ''))
              .filter(text => text.length > 2 && /[a-zA-Z0-9]/.test(text))
              .join(' ');
          })
          .filter(text => text.length > 10)
          .join(' ');
        
        if (extractedText2.length > 200) {
          console.log(`✅ PDF text extracted (fallback method 2) - Text length: ${extractedText2.length} characters`);
          return extractedText2;
        }
        
        // Method 3: Extract readable text from the entire PDF
        const readableText = pdfString
          .replace(/[^\x20-\x7E]/g, ' ') // Remove non-printable characters
          .replace(/\s+/g, ' ') // Normalize whitespace
          .replace(/[^\w\s\.\,\!\?\;\:\-\(\)]/g, '') // Keep only readable characters
          .trim();
        
        // Find the longest continuous text block
        const textBlocks = readableText.split(/\s{3,}/).filter(block => block.length > 50);
        const longestBlock = textBlocks.reduce((longest, current) => 
          current.length > longest.length ? current : longest, '');
        
        if (longestBlock.length > 200) {
          console.log(`✅ PDF text extracted (fallback method 3) - Text length: ${longestBlock.length} characters`);
          return longestBlock;
        }
        
        console.log("⚠️ No readable text content found in PDF");
        return "This PDF appears to be an image-based document or contains no extractable text. Please ensure the PDF contains selectable text content.";
      } catch (fallbackError) {
        console.error("❌ All PDF extraction methods failed:", fallbackError.message);
        return "Error processing PDF file. Please ensure it's a valid PDF with readable text content.";
      }
    }
  }

  // Enhanced document processing function
  async function processDocument(filePath, fileName, genAI) {
    try {
      console.log("📄 Processing document:", fileName);
      
      const fileExtension = path.extname(fileName).toLowerCase();
      let text = '';
      let documentType = 'UNKNOWN';
      
      if (fileExtension === '.txt') {
        text = fs.readFileSync(filePath, 'utf8');
        documentType = 'TEXT';
      } else if (fileExtension === '.pdf') {
        // Read PDF file as buffer
        const dataBuffer = fs.readFileSync(filePath);
        
        // Extract text from PDF using enhanced method
        text = await extractTextFromPDF(dataBuffer);
        documentType = 'PDF';
        
        console.log(`📄 PDF processed - Text length: ${text.length} characters`);
      } else {
        // For other file types, try to read as text
        try {
          text = fs.readFileSync(filePath, 'utf8');
          documentType = 'TEXT';
        } catch (err) {
          throw new Error('Unsupported file format. Please upload a text file (.txt) or PDF file (.pdf)');
        }
      }
      
      // Use Gemini to analyze and summarize the document
      let documentSummary = '';
      try {
        const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });
        const summaryPrompt = `Please analyze this document and provide a brief summary of its main topics and key points. Document content:\n\n${text.substring(0, 8000)}`; // Limit to 8000 chars for API
        const result = await model.generateContent(summaryPrompt);
        const response = await result.response;
        documentSummary = response.text();
      } catch (err) {
        console.error("⚠️ Failed to generate document summary:", err.message);
        documentSummary = "Summary generation failed, but document is ready for queries.";
      }
      
      // Return document info
      return {
        success: true,
        name: fileName,
        text: text,
        summary: documentSummary,
        type: documentType,
        size: text.length,
        processed: true
      };
    } catch (err) {
      console.error("❌ Document processing failed:", err.message);
      return { success: false, error: err.message };
    }
  }

  // Test with a sample text file
  console.log('📝 Testing with sample text file...');
  
  // Create a sample text file
  const sampleText = `
Artificial Intelligence and Machine Learning

Artificial Intelligence (AI) is a branch of computer science that aims to create intelligent machines that work and react like humans. Some of the activities computers with artificial intelligence are designed for include:

1. Speech recognition
2. Learning
3. Planning
4. Problem solving

Machine Learning is a subset of AI that enables computers to learn and improve from experience without being explicitly programmed. It focuses on the development of computer programs that can access data and use it to learn for themselves.

Key Applications:
- Natural Language Processing
- Computer Vision
- Robotics
- Expert Systems
- Autonomous Vehicles

The future of AI holds great promise for transforming industries and improving human lives through automation, personalization, and intelligent decision-making systems.
  `;
  
  const testFilePath = path.join('./documents', 'test_ai_document.txt');
  
  // Ensure documents directory exists
  if (!fs.existsSync('./documents')) {
    fs.mkdirSync('./documents', { recursive: true });
  }
  
  fs.writeFileSync(testFilePath, sampleText);
  
  // Process the test document
  const result = await processDocument(testFilePath, 'test_ai_document.txt', genAI);
  
  if (result.success) {
    console.log('\n✅ Document Processing Test Results:');
    console.log('📄 File:', result.name);
    console.log('📋 Type:', result.type);
    console.log('📊 Size:', result.size, 'characters');
    console.log('📝 Summary:', result.summary);
    console.log('\n📄 Extracted Text (first 200 chars):');
    console.log(result.text.substring(0, 200) + '...');
  } else {
    console.log('❌ Test failed:', result.error);
  }
  
  // Clean up test file
  try {
    fs.unlinkSync(testFilePath);
    console.log('\n🗑️ Test file cleaned up');
  } catch (err) {
    console.error('⚠️ Failed to cleanup test file:', err);
  }
  
  console.log('\n🧪 PDF Processing Test Complete!');
}

// Example for a test PDF file (remove or guard this code):
const testPdfPath = path.join(__dirname, 'test', 'data', '05-versions-space.pdf');
if (fs.existsSync(testPdfPath)) {
  const buffer = fs.readFileSync(testPdfPath);
  // ...pdf-parse usage...
} else {
  console.log('⚠️ Test PDF file not found, skipping PDF parse test.');
}

// Run the test
testPDFProcessing().catch(console.error);