
import  { makeWASocket, useMultiFileAuthState, DisconnectReason, getContentType, downloadMediaMessage, fetchLatestBaileysVersion } from '@whiskeysockets/baileys';
import { GoogleGenerativeAI } from '@google/generative-ai';
import fs from 'fs';
import path from 'path';
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import dotenv from 'dotenv';
import { ChromaClient } from 'chromadb';
import { PDFDocument } from 'pdf-lib';
import qrcode from 'qrcode-terminal';

// Use node-fetch for DuckDuckGo (dynamic import)
const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));

dotenv.config();
console.log("Gemini API Key:", process.env.GEMINI_API_KEY ? "configured" : "missing");

// Enhanced document storage with metadata
const uploadedDocuments = new Map();
let chromaClient = null;
let chromaCollection = null;
// Per-chat context (active document selection)
const chatContexts = new Map();

function getChatContext(jid) {
  const existing = chatContexts.get(jid);
  if (existing) return existing;
  const ctx = { activeDocName: null };
  chatContexts.set(jid, ctx);
  return ctx;
}

function setActiveDocumentForChat(jid, docName) {
  const ctx = getChatContext(jid);
  ctx.activeDocName = docName;
}

function clearActiveDocumentForChat(jid) {
  const ctx = getChatContext(jid);
  ctx.activeDocName = null;
}

function getEnvBool(name, defaultValue) {
  const value = process.env[name];
  if (value === undefined || value === '') return defaultValue;
  return ['1', 'true', 'yes', 'on'].includes(value.toLowerCase());
}

function getMessageText(msg) {
  return (
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.documentMessage?.caption ||
    msg.message?.imageMessage?.caption ||
    msg.message?.videoMessage?.caption ||
    ''
  ).trim();
}

function getAllowedJids() {
  return (process.env.ALLOWED_JIDS || '')
    .split(',')
    .map(jid => jid.trim())
    .filter(Boolean);
}

function isChatAllowed(jid, senderJid) {
  if (!jid) return false;
  if (jid === 'status@broadcast' || jid.endsWith('@newsletter')) return false;

  const isGroup = jid.endsWith('@g.us');
  if (isGroup && !getEnvBool('ENABLE_GROUP_CHATS', false)) return false;

  const allowedJids = getAllowedJids();
  if (allowedJids.length === 0) return true;

  return allowedJids.includes(jid) || allowedJids.includes(senderJid);
}

function hasMediaCommand(text, commands) {
  const lowerText = text.toLowerCase();
  return commands.some(command => lowerText === command || lowerText.startsWith(`${command} `));
}

// Profanity filter helper
const warnings = {};
function containsProfanity(text) {
  // Simple profanity check - you can expand this list or use a library
  const profanityList = ['fuck', 'shit', 'damn', 'bitch', 'asshole']; // Add more as needed
  return profanityList.some(word => text.toLowerCase().includes(word));
}

// Document stats helper
function getDocumentStats() {
  let totalSize = 0;
  let totalDocuments = uploadedDocuments.size;
  
  for (const [, doc] of uploadedDocuments) {
    totalSize += doc.size;
  }
  
  return {
    totalDocuments,
    totalSize,
    averageSize: totalDocuments > 0 ? Math.round(totalSize / totalDocuments) : 0
  };
}

// Audio message handling functions
async function downloadAudioMessage(msg) {
  try {
    const buffer = await downloadMediaMessage(
      msg,
      "buffer",
      {},
      { logger: console }
    );

    const fileName = `audio_${Date.now()}.ogg`;
    const filePath = path.join('./audio', fileName);

    // Ensure audio directory exists
    if (!fs.existsSync('./audio')) {
      fs.mkdirSync('./audio', { recursive: true });
    }

    fs.writeFileSync(filePath, buffer);
    console.log("✅ Audio saved at:", filePath);
    return filePath;
  } catch (err) {
    console.error("❌ Failed to download audio:", err);
    return null;
  }
}

async function sendAudioToGemini(audioPath, genAI) {
  try {
    console.log("🎤 Sending audio to Gemini for processing...");
    
    // Read the audio file as base64
    const audioBuffer = fs.readFileSync(audioPath);
    const base64Audio = audioBuffer.toString('base64');
    
    // Create the model
    const model = genAI.getGenerativeModel({ model: getGeminiModelName() });
    
    // Create the prompt for audio processing
    const prompt = "Please listen to this audio message and respond to the question or request. If it's a question, provide a helpful answer. If it's a request, respond appropriately. If you can't understand the audio clearly, please let me know.";
    
    // Create the content with audio
    const result = await model.generateContent([
      prompt,
      {
        inlineData: {
          mimeType: "audio/ogg",
          data: base64Audio
        }
      }
    ]);
    
    const response = await result.response;
    return response.text();
  } catch (err) {
    console.error("❌ Gemini audio processing failed:", err.message);
    return null;
  }
}

// Enhanced PDF text extraction using pdf-parse library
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

// Helper to get max document size from env
function getMaxDocumentSize() {
  const val = process.env.MAX_DOCUMENT_SIZE;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 8000; // Default to 8000 chars if not set or 0
  return Number(val);
}

function getMaxSummaryChunks() {
  const val = process.env.MAX_SUMMARY_CHUNKS;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 20; // summarize at most 20 chunks
  return Number(val);
}

function getMaxOcrPages() {
  const val = process.env.MAX_OCR_PAGES;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 8; // OCR first 8 pages by default
  return Number(val);
}

function getOcrModelName() {
  return process.env.OCR_MODEL || getGeminiModelName();
}

function getOcrMinLength() {
  const val = process.env.OCR_MIN_LENGTH;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 500; // if parsed text shorter, try OCR
  return Number(val);
}

function getGeminiModelName() {
  return process.env.GEMINI_MODEL || 'gemini-2.5-flash';
}

function getEmbeddingModelName() {
  return process.env.EMBEDDING_MODEL || 'gemini-embedding-001';
}

function extractLinksFromText(text) {
  const urlRegex = /https?:\/\/[\w.-]+(?:\.[\w\.-]+)+(?:[\w\-\._~:\/?#\[\]@!$&'()*+,;=.]+)?/gi;
  const set = new Set((text.match(urlRegex) || []).map(u => u.trim()));
  return Array.from(set).slice(0, 200);
}

async function splitPdfIntoPagesBuffers(pdfBuffer) {
  const srcPdf = await PDFDocument.load(pdfBuffer);
  const total = srcPdf.getPageCount();
  const pages = [];
  for (let i = 0; i < total; i++) {
    const newPdf = await PDFDocument.create();
    const [copied] = await newPdf.copyPages(srcPdf, [i]);
    newPdf.addPage(copied);
    const out = await newPdf.save();
    pages.push(Buffer.from(out));
  }
  return pages;
}

async function ocrPdfWithGemini(pdfBuffer, genAI) {
  try {
    console.log('🔎 Attempting OCR via Gemini (per-page PDF)...');
    const pages = await splitPdfIntoPagesBuffers(pdfBuffer);
    const maxPages = Math.min(getMaxOcrPages(), pages.length);
    const ocrModel = genAI.getGenerativeModel({ model: getOcrModelName() });
    let fullText = '';
    for (let i = 0; i < maxPages; i++) {
      const page = pages[i];
      const base64 = page.toString('base64');
      const prompt = `You are an OCR/transcription assistant. Extract all readable text from this PDF page.\n- Preserve natural reading order as much as possible.\n- Include visible URLs.\n- If signatures, stamps, or handwriting are visible, describe them briefly.\n- If the page is an image or low quality, do your best.\nReturn only the extracted text plus minimal inline notes when needed.`;
      const res = await ocrModel.generateContent([
        prompt,
        { inlineData: { mimeType: 'application/pdf', data: base64 } }
      ]);
      const pageText = (await res.response).text();
      fullText += `\n\n[Page ${i + 1}]\n${pageText}`;
    }
    return fullText.trim();
  } catch (e) {
    console.error('⚠️ OCR via Gemini failed:', e.message);
    return '';
  }
}

// Helper to chunk text
function chunkText(text, chunkSize) {
  const chunks = [];
  let i = 0;
  while (i < text.length) {
    chunks.push(text.slice(i, i + chunkSize));
    i += chunkSize;
  }
  return chunks;
}

// --- Retrieval + Embedding helpers for large documents ---
function getChunkSize() {
  const val = process.env.DOCUMENT_CHUNK_SIZE;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 2000; // default ~2k chars per chunk
  return Number(val);
}

function getMaxEmbedChunks() {
  const val = process.env.MAX_EMBED_CHUNKS;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 300; // default to embed first 300 chunks for speed
  return Number(val);
}

function getRetrievalTopK() {
  const val = process.env.RETRIEVAL_TOP_K;
  if (!val || isNaN(Number(val)) || Number(val) <= 0) return 12;
  return Number(val);
}

function getChromaUrl() {
  return process.env.CHROMA_URL || process.env.CHROMA_ENDPOINT || '';
}

function getChromaCollectionName() {
  return process.env.CHROMA_COLLECTION || 'whatsapp_docs';
}

function getChromaClientOptions(url) {
  const parsed = new URL(url);
  return {
    host: parsed.hostname,
    port: parsed.port ? Number(parsed.port) : (parsed.protocol === 'https:' ? 443 : 80),
    ssl: parsed.protocol === 'https:'
  };
}

async function ensureChromaCollection() {
  const url = getChromaUrl();
  if (!url) return null;
  try {
    if (!chromaClient) {
      chromaClient = new ChromaClient(getChromaClientOptions(url));
    }
    if (!chromaCollection) {
      const name = getChromaCollectionName();
      chromaCollection = await chromaClient.getOrCreateCollection({ name });
    }
    return chromaCollection;
  } catch (e) {
    console.error('⚠️ Failed to init Chroma client:', e.message);
    chromaClient = null;
    chromaCollection = null;
    return null;
  }
}

function cosineSimilarity(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return 0;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    const va = a[i] || 0;
    const vb = b[i] || 0;
    dot += va * vb;
    na += va * va;
    nb += vb * vb;
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

async function embedSingleText(genAI, text) {
  try {
    const model = genAI.getGenerativeModel({ model: getEmbeddingModelName() });
    const res = await model.embedContent({ content: { parts: [{ text }] } });
    // The SDK returns { embedding: { values: number[] } }
    return res?.embedding?.values || [];
  } catch (e) {
    console.error('⚠️ Embedding failed for a chunk:', e.message);
    return [];
  }
}

async function indexDocumentChunks(fileName, text, genAI) {
  const chunkSize = getChunkSize();
  const chunks = chunkText(text, chunkSize);
  const maxChunks = getMaxEmbedChunks();
  const toEmbed = chunks.slice(0, maxChunks);

  const embedded = [];
  for (let i = 0; i < toEmbed.length; i++) {
    const emb = await embedSingleText(genAI, toEmbed[i]);
    if (emb.length > 0) {
      embedded.push({ index: i, text: toEmbed[i], embedding: emb });
    }
  }

  const existing = uploadedDocuments.get(fileName) || {};
  uploadedDocuments.set(fileName, {
    ...existing,
    chunks: embedded,
    totalChunks: chunks.length,
    embeddedChunks: embedded.length,
  });

  // Also persist to Chroma if available
  try {
    const collection = await ensureChromaCollection();
    if (collection && embedded.length > 0) {
      const ids = embedded.map(e => `${fileName}__${e.index}`);
      const embeddings = embedded.map(e => e.embedding);
      const documents = embedded.map(e => e.text);
      const metadatas = embedded.map(e => ({ fileName, chunkIndex: e.index }));
      // Prefer upsert; if not supported, fallback to add
      if (typeof collection.upsert === 'function') {
        await collection.upsert({ ids, embeddings, metadatas, documents });
      } else {
        await collection.add({ ids, embeddings, metadatas, documents });
      }
      console.log(`💾 Stored ${embedded.length} chunks in Chroma collection ${getChromaCollectionName()}`);
    }
  } catch (e) {
    console.error('⚠️ Failed to store chunks in Chroma:', e.message);
  }
}

async function retrieveRelevantChunks(query, genAI, topK = getRetrievalTopK(), allowedDocNames = null) {
  // Compute query embedding once
  let queryEmbedding = [];
  try {
    queryEmbedding = await embedSingleText(genAI, query);
  } catch (e) {
    queryEmbedding = [];
  }

  // Try Chroma first
  try {
    const collection = await ensureChromaCollection();
    if (collection && queryEmbedding.length > 0) {
      let result;
      try {
        if (Array.isArray(allowedDocNames) && allowedDocNames.length > 0) {
          result = await collection.query({ queryEmbeddings: [queryEmbedding], nResults: topK, where: { fileName: { $in: allowedDocNames } } });
        } else {
          result = await collection.query({ queryEmbeddings: [queryEmbedding], nResults: topK });
        }
      } catch (e) {
        // If filtering unsupported, fetch more and post-filter
        result = await collection.query({ queryEmbeddings: [queryEmbedding], nResults: Math.max(topK * 3, topK) });
      }
      const out = [];
      const ids = result.ids?.[0] || [];
      const docs = result.documents?.[0] || [];
      const metas = result.metadatas?.[0] || [];
      const dists = result.distances?.[0] || [];
      for (let i = 0; i < ids.length; i++) {
        const meta = metas[i] || {};
        // Chroma returns distance; convert to similarity-ish
        const score = dists[i] != null ? 1 / (1 + dists[i]) : 0.0;
        const fileName = meta.fileName || 'unknown';
        if (Array.isArray(allowedDocNames) && allowedDocNames.length > 0 && !allowedDocNames.includes(fileName)) continue;
        out.push({ fileName, index: meta.chunkIndex ?? -1, text: docs[i], score });
      }
      if (out.length > 0) return out.slice(0, topK);
    }
  } catch (e) {
    console.error('⚠️ Chroma query failed, falling back to in-memory:', e.message);
  }

  const scored = [];
  for (const [fileName, doc] of uploadedDocuments) {
    if (Array.isArray(allowedDocNames) && allowedDocNames.length > 0 && !allowedDocNames.includes(fileName)) continue;
    if (Array.isArray(doc?.chunks) && doc.chunks.length > 0 && queryEmbedding.length > 0) {
      for (const ch of doc.chunks) {
        const score = cosineSimilarity(queryEmbedding, ch.embedding);
        scored.push({ fileName, index: ch.index, text: ch.text, score });
      }
    } else if (doc?.text) {
      // Fallback lexical search: pick a few windows around keyword matches
      const lower = doc.text.toLowerCase();
      const q = query.toLowerCase().slice(0, 64);
      let pos = lower.indexOf(q);
      if (pos !== -1) {
        const window = 1200;
        const start = Math.max(0, pos - Math.floor(window / 2));
        const end = Math.min(doc.text.length, start + window);
        scored.push({ fileName, index: 0, text: doc.text.slice(start, end), score: 0.25 });
      } else {
        // If no match, take the summary if available
        if (doc.summary) {
          scored.push({ fileName, index: -1, text: doc.summary, score: 0.2 });
        }
      }
    }
  }

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

// Enhanced document processing function with Gemini integration
async function processDocument(filePath, fileName, genAI) {
  try {
    console.log("📄 Processing document:", fileName);
    
    const fileExtension = path.extname(fileName).toLowerCase();
    let text = '';
    let documentType = 'UNKNOWN';
    
    // Text-based formats
    if (['.txt', '.md', '.json', '.csv', '.xml', '.html', '.js', '.py', '.java', '.cpp', '.c', '.php', '.rb', '.go', '.rs', '.swift', '.kt', '.ts', '.jsx', '.tsx', '.vue', '.svelte'].includes(fileExtension)) {
      text = fs.readFileSync(filePath, 'utf8');
      documentType = 'TEXT';
    } else if (fileExtension === '.pdf') {
      // Read PDF file as buffer
      const dataBuffer = fs.readFileSync(filePath);
      
      // Extract text from PDF using enhanced method
      text = await extractTextFromPDF(dataBuffer);
      documentType = 'PDF';
      
      console.log(`📄 PDF processed - Text length: ${text.length} characters`);

      // OCR fallback when text seems too small (likely scanned PDF)
      try {
        if ((text || '').length < getOcrMinLength()) {
          console.log('🖼️ Parsed text is short; trying OCR fallback...');
          const ocrText = await ocrPdfWithGemini(dataBuffer, genAI);
          if (ocrText && ocrText.length > text.length) {
            text = ocrText;
            console.log(`✅ OCR improved text length to ${text.length}`);
          } else {
            console.log('⚠️ OCR did not improve text length; keeping original extraction.');
          }
        }
      } catch (ocrErr) {
        console.error('⚠️ OCR fallback error:', ocrErr.message);
      }
    } else if (['.doc', '.docx', '.rtf'].includes(fileExtension)) {
      // Word document formats - would need additional libraries
      throw new Error('Word document formats (.doc, .docx, .rtf) are not yet supported. Please convert to PDF or text format.');
    } else if (['.xls', '.xlsx', '.csv'].includes(fileExtension)) {
      // Excel/Spreadsheet formats - would need additional libraries
      if (fileExtension === '.csv') {
        text = fs.readFileSync(filePath, 'utf8');
        documentType = 'SPREADSHEET';
      } else {
        throw new Error('Excel formats (.xls, .xlsx) are not yet supported. Please convert to CSV or PDF format.');
      }
    } else if (['.ppt', '.pptx'].includes(fileExtension)) {
      // PowerPoint formats - would need additional libraries
      throw new Error('PowerPoint formats (.ppt, .pptx) are not yet supported. Please convert to PDF or text format.');
    } else if (['.jpg', '.jpeg', '.png', '.gif', '.bmp', '.webp'].includes(fileExtension)) {
      // Image formats - would need OCR
      throw new Error('Image formats are not yet supported. Please convert to PDF or text format.');
    } else {
      // For other file types, try to read as text
      try {
        text = fs.readFileSync(filePath, 'utf8');
        documentType = 'TEXT';
      } catch (err) {
        throw new Error(`Unsupported file format: ${fileExtension}. Please upload a text file (.txt, .md, .json, .csv, .xml, .html) or PDF file (.pdf).`);
      }
    }
    
    // --- Chunking logic ---
    const maxDocSize = getMaxDocumentSize();
    let documentSummary = '';
    try {
      const model = genAI.getGenerativeModel({ model: getGeminiModelName() });
      if (text.length > maxDocSize) {
        // Chunk and summarize each chunk
        const chunks = chunkText(text, maxDocSize);
        const maxSummaryChunks = getMaxSummaryChunks();
        const chunksToSummarize = chunks.slice(0, maxSummaryChunks);
        let chunkSummaries = [];
        for (let i = 0; i < chunksToSummarize.length; i++) {
          const chunkPrompt = `This is chunk ${i + 1} of ${chunks.length} from the document. Please summarize the main topics and key points of this chunk:\n\n${chunksToSummarize[i]}`;
          const result = await model.generateContent(chunkPrompt);
          const response = await result.response;
          chunkSummaries.push(response.text());
        }
        // Combine chunk summaries into a final summary
        const finalPrompt = `Here are summaries of the first ${chunksToSummarize.length} chunks (out of ${chunks.length}) from a document. Provide a concise overall summary capturing the general topic and key points, noting that only the first part was read:\n\n${chunkSummaries.map((s, i) => `Chunk ${i + 1}: ${s}`).join('\n\n')}`;
        const finalResult = await model.generateContent(finalPrompt);
        const finalResponse = await finalResult.response;
        documentSummary = finalResponse.text();
      } else {
        // No chunking needed
        const summaryPrompt = `Please analyze this document and provide a brief summary of its main topics and key points. Document content:\n\n${text}`;
        const result = await model.generateContent(summaryPrompt);
        const response = await result.response;
        documentSummary = response.text();
      }
    } catch (err) {
      console.error("⚠️ Failed to generate document summary:", err.message);
      documentSummary = "Summary generation failed, but document is ready for queries.";
    }
    
    // Detect links in text
    const links = extractLinksFromText(text || '');

    // Store the document with enhanced metadata (without embeddings yet)
    uploadedDocuments.set(fileName, {
      name: fileName,
      text: text,
      summary: documentSummary,
      uploadedAt: new Date().toISOString(),
      type: documentType,
      size: text.length,
      processed: true,
      chunks: [],
      totalChunks: 0,
      embeddedChunks: 0,
      links,
    });

    // Build embeddings for retrieval (best-effort, capped by MAX_EMBED_CHUNKS)
    try {
      console.log('🧭 Indexing document chunks for retrieval...');
      await indexDocumentChunks(fileName, text, genAI);
      const docMeta = uploadedDocuments.get(fileName);
      console.log(`✅ Indexed ${docMeta.embeddedChunks}/${docMeta.totalChunks} chunks for ${fileName}`);
    } catch (indexErr) {
      console.error('⚠️ Failed to index document chunks:', indexErr.message);
    }
    
    console.log("✅ Document processed successfully with Gemini analysis");
    return { success: true, summary: documentSummary };
  } catch (err) {
    console.error("❌ Document processing failed:", err.message);
    return { success: false, error: err.message };
  }
}

// Enhanced function to answer questions about uploaded documents using Gemini
async function answerFromDocuments(question, genAI) {
  try {
    if (uploadedDocuments.size === 0) {
      return "No documents have been uploaded yet. Please upload a text file (.txt) or PDF file (.pdf) first.";
    }
    
    // Get all document texts and summaries
    const documents = [];
    for (const [fileName, doc] of uploadedDocuments) {
      documents.push({
        name: fileName,
        content: doc.text,
        summary: doc.summary,
        type: doc.type
      });
    }
    
    // Create a comprehensive prompt for Gemini
    const model = genAI.getGenerativeModel({ model: getGeminiModelName() });
    
    let prompt = `Based on the following uploaded documents, please answer this question: "${question}"\n\n`;
    prompt += `Available Documents:\n`;
    
    documents.forEach((doc, index) => {
      prompt += `\n--- Document ${index + 1}: ${doc.name} (${doc.type}) ---\n`;
      prompt += `Summary: ${doc.summary}\n`;
      prompt += `Content: ${doc.content}\n`;
    });
    
    prompt += `\nPlease provide a comprehensive answer based on the document content. If the answer is not found in the documents, please say so. Be specific and reference which document(s) your answer comes from.`;
    
    const result = await model.generateContent(prompt);
    const response = await result.response;
    
    return response.text();
  } catch (err) {
    console.error("❌ Document Q&A failed:", err.message);
    return "Sorry, I encountered an error while processing your question about the documents. Please try again.";
  }
}

// Enhanced AI-powered web search function with intelligent content extraction
async function performWebSearch(query, genAI) {
  try {
    console.log(`🔍 Searching for relevant information: "${query}"`);
    
    // First try the Instant Answer API for quick facts
    const instantResponse = await fetch(`https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`);
    const instantData = await instantResponse.json();
    
    let searchData = {
      instantAnswer: null,
      definition: null,
      relatedTopics: [],
      webResults: []
    };
    
    // Collect instant answer if available
    if (instantData.Abstract && instantData.Abstract.trim()) {
      searchData.instantAnswer = instantData.Abstract;
    }
    
    // Collect definition if available
    if (instantData.Definition && instantData.Definition.trim()) {
      searchData.definition = instantData.Definition;
    }
    
    // Collect related topics
    if (instantData.RelatedTopics && instantData.RelatedTopics.length > 0) {
      searchData.relatedTopics = instantData.RelatedTopics
        .filter(topic => topic.Text && topic.Text.trim())
        .slice(0, 5)
        .map(topic => topic.Text);
    }
    
    // Get comprehensive web search results
    try {
      const searchUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const htmlResponse = await fetch(searchUrl, {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
        }
      });
      
      if (htmlResponse.ok) {
        const html = await htmlResponse.text();
        
        // Enhanced extraction patterns
        const resultBlockRegex = /<div[^>]*class="[^"]*result[^"]*"[^>]*>[\s\S]*?<\/div>/g;
        const titleRegex = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*>([^<]+)<\/a>/;
        const snippetRegex = /<a[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/a>/;
        const altSnippetRegex = /<span[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([^<]+)<\/span>/;
        const urlRegex = /<a[^>]*href="([^"]+)"[^>]*class="[^"]*result__a[^"]*"/;
        
        let resultMatch;
        while ((resultMatch = resultBlockRegex.exec(html)) !== null && searchData.webResults.length < 8) {
          const block = resultMatch[0];
          
          let title = null;
          let snippet = null;
          let url = null;
          
          // Extract title
          let titleMatch = titleRegex.exec(block);
          if (titleMatch) {
            title = titleMatch[1].trim();
          }
          
          // Extract snippet with multiple patterns
          let snippetMatch = snippetRegex.exec(block) || altSnippetRegex.exec(block);
          if (snippetMatch) {
            snippet = snippetMatch[1].trim();
          } else {
            // Look for any meaningful text content
            const textContentRegex = />([^<]{40,200}[.!?])/g;
            let textMatch;
            while ((textMatch = textContentRegex.exec(block)) !== null) {
              const text = textMatch[1].trim();
              if (text.length > 40 && !text.includes('http') && !text.includes('www') && !text.includes('class=')) {
                snippet = text;
                break;
              }
            }
          }
          
          // Extract URL
          let urlMatch = urlRegex.exec(block);
          if (urlMatch) {
            url = urlMatch[1];
          }
          
          if (title && snippet) {
            searchData.webResults.push({
              title,
              snippet,
              url: url || 'N/A'
            });
          }
        }
      }
    } catch (scrapeError) {
      console.log('⚠️ Web scraping failed:', scrapeError.message);
    }
    
    // Use AI to analyze and synthesize the collected information
    if (searchData.instantAnswer || searchData.definition || searchData.relatedTopics.length > 0 || searchData.webResults.length > 0) {
      try {
        const model = genAI.getGenerativeModel({ model: getGeminiModelName() });
        
        // Prepare comprehensive data for AI analysis
        let dataForAnalysis = `Search Query: "${query}"\n\n`;
        
        if (searchData.instantAnswer) {
          dataForAnalysis += `Instant Answer: ${searchData.instantAnswer}\n\n`;
        }
        
        if (searchData.definition) {
          dataForAnalysis += `Definition: ${searchData.definition}\n\n`;
        }
        
        if (searchData.relatedTopics.length > 0) {
          dataForAnalysis += `Related Topics:\n${searchData.relatedTopics.map(topic => `• ${topic}`).join('\n')}\n\n`;
        }
        
        if (searchData.webResults.length > 0) {
          dataForAnalysis += `Web Search Results:\n`;
          searchData.webResults.forEach((result, index) => {
            dataForAnalysis += `${index + 1}. Title: ${result.title}\n   Content: ${result.snippet}\n\n`;
          });
        }
        
        const analysisPrompt = `You are an intelligent search assistant. Analyze the following search results for the query "${query}" and provide a comprehensive, well-structured response that:

1. Directly answers the user's query with the most relevant information
2. Synthesizes information from multiple sources when applicable
3. Highlights key facts, definitions, or explanations
4. Organizes information logically with clear sections
5. Removes redundant or less relevant details
6. Uses emojis appropriately for better readability
7. Keeps the response concise but informative (aim for 300-500 words max)

Search Data to Analyze:
${dataForAnalysis}

Provide a well-formatted response that gives the user exactly what they're looking for:`;
        
        const result = await model.generateContent(analysisPrompt);
        const aiResponse = await result.response;
        const synthesizedAnswer = aiResponse.text();
        
        return `🔍 **Search Results for "${query}":**\n\n${synthesizedAnswer}`;
        
      } catch (aiError) {
        console.log('⚠️ AI analysis failed, falling back to basic results:', aiError.message);
        
        // Fallback to basic formatting if AI fails
        let results = [];
        
        if (searchData.instantAnswer) {
          results.push(`📋 **Quick Answer:** ${searchData.instantAnswer}`);
        }
        
        if (searchData.definition) {
          results.push(`📖 **Definition:** ${searchData.definition}`);
        }
        
        if (searchData.relatedTopics.length > 0) {
          results.push(`🔗 **Related Information:**\n${searchData.relatedTopics.map(topic => `• ${topic}`).join('\n')}`);
        }
        
        if (searchData.webResults.length > 0) {
          const webResults = searchData.webResults.slice(0, 5).map((result, index) => {
            return `**${index + 1}. ${result.title}**\n${result.snippet}`;
          });
          results.push(`🌐 **Web Results:**\n${webResults.join('\n\n')}`);
        }
        
        return `🔍 **Search Results for "${query}":**\n\n${results.join('\n\n')}`;
      }
    }
    
    // If no data was collected, provide helpful message
    return `🔍 **Search Results for "${query}":**\n\n❌ No specific results found. This might be due to:\n• Very specific or uncommon search terms\n• Network connectivity issues\n• Search engine rate limiting\n\nTry rephrasing your search query or ask me directly using !ai instead.`;
    
  } catch (error) {
    console.error('❌ Web search error:', error.message);
    return `❌ Search failed for "${query}": ${error.message}\n\nTry using !ai instead for general questions.`;
  }
}

/**
 * Bot Setup Summary (4 Steps)
 * * 1️ Load WhatsApp Session:
 * - Uses `useMultiFileAuthState` to load login credentials from `./auth`.
 * - Ensures the bot stays logged in across restarts.
 * * 2️ Initialize Gemini AI:
 * - Creates a Gemini client using the API key from `.env`.
 * - Prepares the bot to generate smart replies via Google's AI.
 * * 3️ Define AI Response Helper:
 * - `getGeminiResponse(prompt)` sends user input to Gemini.
 * - Waits for and returns the AI-generated reply text.
 * * 4️ Connect to WhatsApp:
 * - Creates the bot socket using `makeWASocket`.
 * - Authenticates with the loaded session and connects to WhatsApp Web.
 */

async function main() {
  if (!process.env.GEMINI_API_KEY) {
    console.error("Missing GEMINI_API_KEY. Add it to .env before starting the bot.");
    process.exit(1);
  }

  const { state, saveCreds } = await useMultiFileAuthState('./auth');
  const { version, isLatest } = await fetchLatestBaileysVersion();
  console.log(`Using WhatsApp Web version ${version.join('.')} (${isLatest ? 'latest' : 'fallback'})`);
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

  async function getGeminiResponse(prompt) {
    const model = genAI.getGenerativeModel({ model: getGeminiModelName() });
    const result = await model.generateContent(prompt);
    const response = await result.response;
    return response.text();
  }

  const sock = makeWASocket({
    auth: state,
    version,
    browser: ["Ubuntu", "Chrome", "22.04"],
    generateHighQualityLinkPreview: false,
  });

  /**
 * WhatsApp Connection Handler
 * * - Listens for connection updates (QR, connect, disconnect).
 * - Displays QR code in terminal when needed.
 * - Logs success when connected.
 * - Logs reason if disconnected and exits the bot.
 */

  // Handle QR code display and connection status
  sock.ev.on('connection.update', ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      console.log('\nScan this QR Code with WhatsApp:\n');
      qrcode.generate(qr, { small: true });
    }
    if (connection === 'close') {
      const reason = lastDisconnect?.error?.output?.statusCode;
      console.log('❌ Disconnected. Reason:', reason);
      if (reason === DisconnectReason.restartRequired) {
        console.log('Restart required after pairing. Reconnecting...');
        main();
        return;
      }
      if (reason !== DisconnectReason.loggedOut) {
        console.log('Connection closed. Reconnecting...');
        main();
        return;
      }
      console.log('Logged out. Delete auth/ and scan again if you want to relink.');
      process.exit(1);
    } else if (connection === 'open') {
      console.log('✅ WhatsApp Bot is online!');
    }
  });

  /**
 * Incoming Message Handler
 * * - Listens for all new messages via `messages.upsert`.
 * - Skips:
 * Messages not from 'notify' type
 * Messages with no content
 * Bot's own messages (except the owner)
 * Messages without the `!ai` trigger
 * - Extracts useful fields like senderJid and text content.
 */

  // Handle incoming messages
  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    console.log("messages.upsert event fired", { type, messagesLength: messages.length });
    if (type !== 'notify') return;

    for (const msg of messages) {
      console.log("🔎 Checking message:", JSON.stringify(msg, null, 2));

      if (!msg.message) {
        console.log("⛔ No message content, skipping.");
        continue;
      }
      const jid = msg.key.remoteJid;
      const senderJid = msg.key.participant || msg.key.remoteJid;
      if (!isChatAllowed(jid, senderJid)) {
        console.log("⛔ Chat is not allowed, skipping.", { jid, senderJid });
        continue;
      }

      // Skip messages sent by the bot itself
      if (msg.key.fromMe) {
        console.log("⛔ Message is from me (the bot), skipping.");
        continue;
      }
      
      // Check for different message types
      const messageType = getContentType(msg.message);
      const text = getMessageText(msg);
      console.log('📥 New Message Type:', messageType, 'from:', jid);

      // Handle document uploads
      if (messageType === 'documentMessage') {
        console.log("📄 Document message received!");
        if (getEnvBool('REQUIRE_COMMAND_FOR_MEDIA', true) && !hasMediaCommand(text, ['!doc', '!document'])) {
          console.log("⛔ Document has no media command caption, skipping.");
          continue;
        }
        
        try {
          const buffer = await downloadMediaMessage(msg, "buffer", {}, { logger: console });
          const fileName = msg.message.documentMessage.fileName || `document_${Date.now()}.txt`;
          const filePath = path.join('./documents', fileName);
          
          // Ensure documents directory exists
          if (!fs.existsSync('./documents')) {
            fs.mkdirSync('./documents', { recursive: true });
          }
          
          fs.writeFileSync(filePath, buffer);
          
          // Process the document with Gemini
          const result = await processDocument(filePath, fileName, genAI);
          
          if (result.success) {
            const doc = uploadedDocuments.get(fileName);
            const linksPreview = (doc.links || []).slice(0, 5);
            const linksSection = linksPreview.length > 0
              ? `\n🔗 Links detected (${doc.links.length} total):\n${linksPreview.map(l => `• ${l}`).join('\n')}${doc.links.length > linksPreview.length ? '\n…' : ''}`
              : '';
            await sock.sendMessage(jid, { 
              text: `📄 **Document Uploaded Successfully!**\n\n📁 File: ${fileName}\n📋 Type: ${doc.type}\n📊 Size: ${doc.size} characters\n🧭 Indexed Chunks: ${doc.embeddedChunks}/${doc.totalChunks}\n✅ Status: Processed and ready for questions${linksSection}\n\n📝 **Document Summary:**\n${result.summary}\n\n💡 **How to use:**\n• Ask \`!ai What's in this document?\` - Document-specific answers\n• Ask \`!ai What is machine learning?\` - Combines document knowledge with general AI\n• Ask \`!ai Latest news about AI?\` - Combines document knowledge with web search\n\n🎯 The AI uses embeddings + retrieval + OCR fallback for scanned pages.` 
            }, { quoted: msg });
          } else {
            await sock.sendMessage(jid, { 
              text: `❌ Failed to process document: ${result.error}\n\nPlease ensure it's a valid text file (.txt) or PDF file (.pdf).` 
            }, { quoted: msg });
          }
          
          // Clean up the file
          try {
            fs.unlinkSync(filePath);
          } catch (cleanupErr) {
            console.error("⚠️ Failed to cleanup document file:", cleanupErr);
          }
          
        } catch (err) {
          console.error("❌ Document processing error:", err);
          await sock.sendMessage(jid, { text: "❌ Error processing document." }, { quoted: msg });
        }
      }

      // Handle audio messages
      if (messageType === 'audioMessage' || messageType === 'pttMessage') {
        console.log("🎧 Audio message received!");
        if (getEnvBool('REQUIRE_COMMAND_FOR_MEDIA', true) && !hasMediaCommand(text, ['!audio', '!voice'])) {
          console.log("⛔ Audio has no media command caption, skipping.");
          continue;
        }
        
        try {
          // Download the audio file
          const audioPath = await downloadAudioMessage(msg);
          if (!audioPath) {
            await sock.sendMessage(jid, { text: "❌ Failed to download audio message." }, { quoted: msg });
            continue;
          }

          // Send audio to Gemini for processing
          const geminiResponse = await sendAudioToGemini(audioPath, genAI);
          
          if (!geminiResponse) {
            await sock.sendMessage(jid, { 
              text: `🎤 **Audio Message Received**\n\n❌ Failed to process audio with Gemini. Please try again or send a text message with !ai for AI responses.` 
            }, { quoted: msg });
            continue;
          }

          // Send Gemini's response back
          await sock.sendMessage(jid, { 
            text: `🎤 **Audio Response from Gemini:**\n\n${geminiResponse}` 
          }, { quoted: msg });

          // Clean up the audio file
          try {
            fs.unlinkSync(audioPath);
            console.log("🗑️ Audio file cleaned up:", audioPath);
          } catch (cleanupErr) {
            console.error("⚠️ Failed to cleanup audio file:", cleanupErr);
          }

        } catch (err) {
          console.error("❌ Audio processing error:", err);
          await sock.sendMessage(jid, { text: "❌ Error processing audio message." }, { quoted: msg });
        }
        continue;
      }

      // Handle image messages (OCR + brief description)
      if (messageType === 'imageMessage') {
        console.log('🖼️ Image message received!');
        if (getEnvBool('REQUIRE_COMMAND_FOR_MEDIA', true) && !hasMediaCommand(text, ['!image', '!ocr'])) {
          console.log("⛔ Image has no media command caption, skipping.");
          continue;
        }

        try {
          const buffer = await downloadMediaMessage(msg, 'buffer', {}, { logger: console });
          const mime = msg.message?.imageMessage?.mimetype || 'image/jpeg';
          const base64 = Buffer.from(buffer).toString('base64');
          const ocrModel = genAI.getGenerativeModel({ model: getOcrModelName() });
          const prompt = 'Extract all readable text from this image. Then list any visible URLs. Finally, provide a very brief description of notable elements (e.g., signatures, stamps, handwriting).';
          const res = await ocrModel.generateContent([
            prompt,
            { inlineData: { mimeType: mime, data: base64 } }
          ]);
          const reply = (await res.response).text();
          await sock.sendMessage(jid, { text: `🖼️ **Image Analysis**\n\n${reply}` }, { quoted: msg });
        } catch (e) {
          console.error('❌ Image processing error:', e);
          await sock.sendMessage(jid, { text: '❌ Error processing image.' }, { quoted: msg });
        }
        continue;
      }

      // Handle text messages
      console.log('📥 New Message:', { text, from: jid });

      if (!text) {
        console.log("⛔ No text found in message, skipping.");
        continue;
      }

      // Check for different command types
      const lowerText = text.toLowerCase();
      
      // List uploaded documents with enhanced info
      if (lowerText.startsWith('!docs')) {
        if (uploadedDocuments.size === 0) {
          await sock.sendMessage(jid, { text: "📚 **No documents uploaded yet.**\n\nUpload a text file (.txt) or PDF file (.pdf) to add it to the knowledge base." }, { quoted: msg });
        } else {
          const stats = getDocumentStats();
          let docsList = `📚 **Uploaded Documents (${stats.totalDocuments} total)**\n\n`;
          let idx = 1;
          for (const [fileName, doc] of uploadedDocuments) {
            docsList += `${idx}. **${fileName}**\n`;
            docsList += `   Type: ${doc.type}\n`;
            docsList += `   Size: ${doc.size} characters\n`;
            docsList += `   Uploaded: ${new Date(doc.uploadedAt).toLocaleString()}\n`;
            docsList += `   Indexed: ${doc.embeddedChunks}/${doc.totalChunks}\n\n`;
            idx++;
          }
          const ctx = getChatContext(jid);
          docsList += `🧭 Active document: ${ctx.activeDocName || 'none'}\n`;
          docsList += `\nSet context: !use <index|fileName>  |  Show context: !context  |  Clear: !resetcontext\n`;
          
          docsList += `📊 **Statistics:**\n`;
          docsList += `   Total Size: ${stats.totalSize} characters\n`;
          docsList += `   Average Size: ${stats.averageSize} characters\n`;
          
          await sock.sendMessage(jid, { text: docsList }, { quoted: msg });
        }
        continue;
      }

      // Set active document context: !use <index|fileName>
      if (lowerText.startsWith('!use')) {
        const arg = text.slice(4).trim();
        if (!arg) {
          await sock.sendMessage(jid, { text: 'Usage: !use <index|fileName>' }, { quoted: msg });
          continue;
        }
        let chosen = null;
        if (/^\d+$/.test(arg)) {
          const targetIndex = parseInt(arg, 10);
          let i = 1;
          for (const [fileName] of uploadedDocuments) {
            if (i === targetIndex) { chosen = fileName; break; }
            i++;
          }
        } else {
          // exact match or case-insensitive fallback
          for (const [fileName] of uploadedDocuments) {
            if (fileName === arg || fileName.toLowerCase() === arg.toLowerCase()) { chosen = fileName; break; }
          }
        }
        if (!chosen) {
          await sock.sendMessage(jid, { text: '❌ Document not found. Use !docs to see the list.' }, { quoted: msg });
          continue;
        }
        setActiveDocumentForChat(jid, chosen);
        await sock.sendMessage(jid, { text: `🧭 Active document set to: ${chosen}` }, { quoted: msg });
        continue;
      }

      if (lowerText.startsWith('!context')) {
        const ctx = getChatContext(jid);
        await sock.sendMessage(jid, { text: `🧭 Active document: ${ctx.activeDocName || 'none'}` }, { quoted: msg });
        continue;
      }

      if (lowerText.startsWith('!resetcontext')) {
        clearActiveDocumentForChat(jid);
        await sock.sendMessage(jid, { text: '🧭 Active document cleared.' }, { quoted: msg });
        continue;
      }

      // Clear documents
      if (lowerText.startsWith('!clear')) {
        uploadedDocuments.clear();
        await sock.sendMessage(jid, { text: "🗑️ All uploaded documents have been cleared." }, { quoted: msg });
        continue;
      }

      // Web search command
      if (lowerText.startsWith('!search')) {
        const query = text.slice(8).trim(); // remove '!search'
        
        if (!query) {
          await sock.sendMessage(jid, { text: "🔍 Please provide a search query. Usage: !search <query>" }, { quoted: msg });
          continue;
        }

        try {
          console.log('🔍 Performing web search:', query);
          const searchResults = await performWebSearch(query, genAI);
          await sock.sendMessage(jid, { 
            text: searchResults 
          }, { quoted: msg });
        } catch (err) {
          console.error("❌ Search Error:", err.message);
          await sock.sendMessage(jid, { text: "❌ Error performing web search" }, { quoted: msg });
        }   
        continue;
      }

      // AI command with enhanced document support and web search
      if (lowerText.startsWith('!ai')) {
        const prompt = text.slice(3).trim();

        // Profanity filter logic
        if (containsProfanity(prompt)) {
          // Track warnings per group and user
          if (!warnings[jid]) warnings[jid] = {};
          const userJid = msg.key.participant || msg.key.remoteJid;
          if (!warnings[jid][userJid]) warnings[jid][userJid] = 0;
          warnings[jid][userJid]++;

          const warningCount = warnings[jid][userJid];
          if (warningCount < 3) {
            await sock.sendMessage(jid, {
              text: `⚠️ Please avoid using offensive language. Warning ${warningCount}/3.`
            }, { quoted: msg });
            continue;
          } else {
            // Kick user from group after 3 warnings
            try {
              await sock.groupParticipantsUpdate(jid, [userJid], 'remove');
              await sock.sendMessage(jid, {
                text: `🚫 User has been removed for repeated use of offensive language.`
              });
            } catch (err) {
              await sock.sendMessage(jid, {
                text: `❌ Failed to remove user, but they have reached 3 warnings.`
              });
            }
            continue;
          }
        }

        try {
          console.log('🧠 Processing AI request:', prompt);

          // Intent detection for smart context routing
          const docOnlyPhrases = [
            'read the document',
            'summarize the document',
            'what does the document say',
            'explain the document',
            'analyze the document',
            'document only',
            'from the document',
            'in the document'
          ];
          const webOnlyPhrases = [
            'search the web',
            'web only',
            'find online',
            'from the web',
            'on the internet',
            'internet only'
          ];
          const promptLower = prompt.toLowerCase();
          const isDocOnly = docOnlyPhrases.some(p => promptLower.includes(p));
          const isWebOnly = webOnlyPhrases.some(p => promptLower.includes(p));

          let docsContext = '';
          if (uploadedDocuments.size > 0 && !isWebOnly) {
            const ctx = getChatContext(jid);
            const allowed = ctx.activeDocName ? [ctx.activeDocName] : null;
            const retrieved = await retrieveRelevantChunks(prompt, genAI, getRetrievalTopK(), allowed);
            if (retrieved.length > 0) {
              docsContext += `Retrieved top ${retrieved.length} relevant passages from uploaded documents.\n\n`;
              retrieved.forEach((r, idx) => {
                docsContext += `#${idx + 1} | Doc: ${r.fileName} | Chunk: ${r.index} | Score: ${r.score.toFixed(3)}\n${r.text}\n\n`;
              });
            }
          }

          let webResults = '';
          if (!isDocOnly) {
            webResults = await performWebSearch(prompt, genAI);
          }

          // Build prompt for Gemini based on intent
          let combinedPrompt = '';
          if (isDocOnly) {
            combinedPrompt = `Answer the following question using ONLY the uploaded documents.\n\nQuestion: "${prompt}"\n\n--- Retrieved Document Context ---\n${docsContext || 'No context available.'}\n\nIf the answer is not found in the documents, say so.`;
          } else if (isWebOnly) {
            combinedPrompt = `Answer the following question using ONLY web search results.\n\nQuestion: "${prompt}"\n\n--- Web Search Results ---\n${webResults}\n\nIf the answer is not found in the web results, say so.`;
          } else {
            combinedPrompt = `Answer the following question using all available sources:\n\nQuestion: "${prompt}"\n\n`;
            if (docsContext) {
              combinedPrompt += `--- Retrieved Document Context ---\n${docsContext}\n`;
            }
            combinedPrompt += `--- Web Search Results ---\n${webResults}\n\n`;
            combinedPrompt += `--- General Knowledge ---\nUse your own knowledge if needed.\n\nProvide a comprehensive, referenced answer.`;
          }

          const response = await getGeminiResponse(combinedPrompt);

          await sock.sendMessage(jid, {
            text: `🤖 **AI Response:**\n\n${response}`
          }, { quoted: msg });
        } catch (err) {
          console.error("❌ AI Error:", err.message);
          await sock.sendMessage(jid, { text: `❌ Error from AI: ${err.message}` }, { quoted: msg });
        }
        continue;
      }

      // Help command
      if (lowerText.startsWith('!help')) {
        const helpText = `🤖 **WhatsApp AI Bot - Complete Guide**

**📝 Basic Commands:**
• \`!ai <question>\` - Ask any question (combines all features)
• \`!help\` - Show this help message

**📄 Document Features:**
• Send any PDF/TXT file - Upload documents for AI to learn from
• \`!docs\` - List uploaded documents
• \`!use <index|fileName>\` - Set active document for this chat
• \`!context\` - Show active document
• \`!resetcontext\` - Clear active document
• \`!clear\` - Clear all uploaded documents

**🔍 Web Search Features:**
• \`!search <query>\` - Search the web

**🎤 Voice Features:**
• Send voice messages - AI will transcribe and respond

**🖼️ Image OCR:**
• Send an image - Bot will OCR and describe it

**🧠 Smart AI Logic:**
The bot intelligently combines:
• 📄 Document knowledge (if documents uploaded)
• 🔍 Web search (for current/recent topics)
• 🤖 General AI knowledge
• 🎤 Voice processing
• 🖼️ OCR for scanned PDFs/images

**💡 Examples:**
• \`!ai What is machine learning?\` - General AI response
• \`!ai What's the latest news about AI?\` - Web search + AI
• \`!ai What does the uploaded document say about AI?\` - Document search
• Send a PDF file, then ask \`!ai What's in this document?\` - Document analysis

**🔧 Status:**
• Documents: ${uploadedDocuments.size} uploaded
• Web Search: ✅ Available (DuckDuckGo)
• Voice Processing: ✅ Available`;

        await sock.sendMessage(jid, { text: helpText }, { quoted: msg });
        continue;
      }

      // If no command matches, skip
      console.log("⛔ Message does not start with any recognized command (!ai, !docs, !clear, !search, !help), skipping.");
    }
  });

  // Save creds when updated
  sock.ev.on('creds.update', saveCreds);
}

main().catch(console.error);
