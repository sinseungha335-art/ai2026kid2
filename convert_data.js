const fs = require('fs');
const path = require('path');

// Ensure data directory exists
const dataDir = path.join(__dirname, 'data');
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

console.log("Reading 전국어린이보호구역표준데이터.csv ...");
const buffer = fs.readFileSync(path.join(__dirname, '전국어린이보호구역표준데이터.csv'));

let text = '';
try {
  const decoder = new TextDecoder('euc-kr');
  text = decoder.decode(buffer);
} catch (e) {
  console.log("EUC-KR decoder failed, falling back to utf8:", e.message);
  text = buffer.toString('utf8');
}

const lines = text.split(/\r?\n/);
if (lines.length < 2) {
  console.error("CSV file empty or invalid!");
  process.exit(1);
}

// Simple CSV line parser handling quotes
function parseCSVLine(line) {
  const result = [];
  let current = '';
  let inQuotes = false;
  
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      inQuotes = !inQuotes;
    } else if (char === ',' && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current.trim());
  return result;
}

const header = parseCSVLine(lines[0]);
console.log("Header fields:", header);

// Find field indices
const idxType = header.findIndex(h => h.includes('시설종류'));
const idxName = header.findIndex(h => h.includes('대상시설명'));
const idxAddrRoad = header.findIndex(h => h.includes('소재지도로명주소'));
const idxAddrJibun = header.findIndex(h => h.includes('소재지지번주소'));
const idxLat = header.findIndex(h => h.includes('위도'));
const idxLng = header.findIndex(h => h.includes('경도'));
const idxAgency = header.findIndex(h => h.includes('관리기관명'));
const idxPolice = header.findIndex(h => h.includes('관할경찰서명'));
const idxCctvYn = header.findIndex(h => h.includes('CCTV설치여부'));
const idxCctvCnt = header.findIndex(h => h.includes('CCTV설치대수'));
const idxWidth = header.findIndex(h => h.includes('보호구역도로폭'));

console.log("Indices:", { idxType, idxName, idxAddrRoad, idxAddrJibun, idxLat, idxLng, idxPolice, idxCctvYn, idxCctvCnt, idxWidth });

function parseWidth(val) {
  if (!val) return 8;
  const cleaned = val.replace(/m/gi, '').trim();
  if (cleaned.includes('~') || cleaned.includes('-')) {
    const parts = cleaned.split(/[~-]/).map(p => parseFloat(p)).filter(p => !isNaN(p));
    if (parts.length >= 2) return (parts[0] + parts[1]) / 2;
    if (parts.length === 1) return parts[0];
  }
  const num = parseFloat(cleaned);
  return isNaN(num) ? 8 : num;
}

const zones = [];
let validCount = 0;
let invalidCount = 0;

for (let i = 1; i < lines.length; i++) {
  const line = lines[i].trim();
  if (!line) continue;
  
  const cols = parseCSVLine(line);
  if (cols.length < 6) {
    invalidCount++;
    continue;
  }
  
  const lat = parseFloat(cols[idxLat]);
  const lng = parseFloat(cols[idxLng]);
  
  // Validation: South Korea bounding box
  if (isNaN(lat) || isNaN(lng) || lat < 33 || lat > 39 || lng < 124 || lng > 132) {
    invalidCount++;
    continue;
  }
  
  const cctvCnt = parseInt(cols[idxCctvCnt]) || 0;
  const cctvYn = (cols[idxCctvYn] && cols[idxCctvYn].toUpperCase() === 'Y') || cctvCnt > 0 ? 'Y' : 'N';
  const width = parseWidth(cols[idxWidth]);
  
  zones.push({
    id: validCount + 1,
    type: cols[idxType] || '어린이보호구역',
    name: cols[idxName] || '보호구역',
    addr_road: cols[idxAddrRoad] || '',
    addr_jibun: cols[idxAddrJibun] || '',
    lat: Math.round(lat * 1e7) / 1e7,
    lng: Math.round(lng * 1e7) / 1e7,
    agency: cols[idxAgency] || '',
    police: cols[idxPolice] || '관할경찰서 정보 없음',
    cctv_yn: cctvYn,
    cctv_cnt: cctvCnt,
    width: Math.round(width * 10) / 10
  });
  
  validCount++;
}

console.log(`Processed ${validCount} valid zones (${invalidCount} invalid/skipped).`);

// Save as window.SCHOOL_ZONES JS file
const outputPath = path.join(dataDir, 'schoolzones.js');
const fileContent = `window.SCHOOL_ZONES = ${JSON.stringify(zones)};\n`;

fs.writeFileSync(outputPath, fileContent, 'utf8');
console.log(`Successfully written ${outputPath} (${(fileContent.length / 1024 / 1024).toFixed(2)} MB)`);
