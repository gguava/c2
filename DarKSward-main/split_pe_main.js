#!/usr/bin/env node
// Split pe_main.js into multiple syntactically complete files for chunked evaluateScript.
//
// Structure:
// 1. pe_main.js:        header + globalThis.__webpack_modules__ = {} + module chunk 0
// 2. pe_main_modules_N.js: additional module chunks (appending to globalThis.__webpack_modules__)
// 3. pe_main_entry.js:  webpack runtime + entry point (reads globalThis.__webpack_modules__)
//
// Key fix: module entries end with /***/ }), (comma) in the original object literal.
// We strip the comma and add semicolon for standalone assignment statements.

const fs = require('fs');
const path = require('path');

const inputPath = path.resolve(__dirname, 'pe_main.js');
const backupPath = inputPath + '.bak';

if (fs.existsSync(backupPath)) {
    fs.copyFileSync(backupPath, inputPath);
    console.log('Restored from backup');
}

const content = fs.readFileSync(inputPath, 'utf8');
const lines = content.split('\n');
console.log(`Input: ${lines.length} lines, ${Buffer.byteLength(content, 'utf8')} bytes`);

// === Find boundaries ===
let wpStart = -1;
for (let i = 0; i < lines.length; i++) {
    if (lines[i].includes('webpackBootstrap')) { wpStart = i; break; }
}
let modulesStart = -1;
for (let i = wpStart + 1; i < wpStart + 5; i++) {
    if (lines[i].includes('var __webpack_modules__')) { modulesStart = i; break; }
}
let modulesEnd = -1;
for (let i = modulesStart + 1; i < lines.length; i++) {
    if (lines[i].trim() === '/******/ 	});') {
        let next = i + 1;
        while (next < lines.length && lines[next].trim() === '') next++;
        if (next < lines.length && (lines[next].includes('module cache') || lines[next].includes('/***'))) {
            modulesEnd = i; break;
        }
    }
}
let entryExports = -1;
for (let i = modulesEnd + 1; i < modulesEnd + 200; i++) {
    if (lines[i].includes('var __webpack_exports__')) { entryExports = i; break; }
}
let wpEnd = -1;
for (let i = entryExports; i < lines.length; i++) {
    if (lines[i].trim() === '/******/ })()') { wpEnd = i; break; }
}
let catchLine = -1;
for (let i = wpEnd + 1; i < Math.min(wpEnd + 10, lines.length); i++) {
    if (lines[i].includes('} catch (error)')) { catchLine = i; break; }
}

console.log(`wp=${wpStart+1} mod=${modulesStart+1}-${modulesEnd+1} entry=${entryExports+1}-${wpEnd+1} catch=${catchLine+1}`);

// === Extract modules ===
// Module lines are between modulesStart+2 (first /***/ "./...") and modulesEnd
const moduleLines = lines.slice(modulesStart + 2, modulesEnd);

// Group lines into module parts by detecting header lines: /***/ "./path":
const moduleParts = [];
let currentModule = null;

for (const line of moduleLines) {
    if (/^\/\*{3}\/ "/.test(line.trimEnd())) {
        if (currentModule !== null) moduleParts.push(currentModule);
        currentModule = line;
    } else if (currentModule !== null) {
        currentModule += '\n' + line;
    }
}
if (currentModule !== null) moduleParts.push(currentModule);
console.log(`Found ${moduleParts.length} modules`);

// Convert a module part to a standalone globalThis assignment
function moduleToGlobal(mod) {
    const firstLine = mod.split('\n')[0];
    const q1 = firstLine.indexOf('"');
    const q2 = firstLine.indexOf('"', q1 + 1);
    if (q1 === -1 || q2 === -1) return mod + '\n';

    const moduleId = firstLine.substring(q1 + 1, q2);
    // restOfMod = everything after the header line (includes comment, function open, body, close)
    let restOfMod = mod.substring(firstLine.length);

    // Fix trailing: the module body ends with /***/ }), or /***/ })
    // In an object literal the comma is fine, but in an assignment it's a syntax error.
    // Replace trailing comma-close with just close + semicolon.
    // The last line of restOfMod should be something like: /***/ }), or /***/ })
    // Strip trailing comma, add semicolon
    restOfMod = restOfMod.replace(/(\/\*{3}\/\s*\}\)),?\s*$/, '$1;\n');
    // Also handle the case where the closing is just }), or })
    restOfMod = restOfMod.replace(/(\}\)),?\s*$/, '$1;\n');

    return `globalThis.__webpack_modules__["${moduleId}"] =${restOfMod}`;
}

// === Split modules into chunks by size ===
const MAX_CHUNK_SIZE = 200 * 1024;
const moduleChunks = [];
let currentChunk = '';
let currentSize = 0;

for (const mod of moduleParts) {
    const modStr = moduleToGlobal(mod);
    const modSize = Buffer.byteLength(modStr, 'utf8');

    if (currentSize + modSize > MAX_CHUNK_SIZE && currentChunk.length > 0) {
        moduleChunks.push(currentChunk);
        currentChunk = '';
        currentSize = 0;
    }
    currentChunk += modStr;
    currentSize += modSize;
}
if (currentChunk.length > 0) {
    moduleChunks.push(currentChunk);
}

console.log(`Split into ${moduleChunks.length} module chunks:`);
for (let i = 0; i < moduleChunks.length; i++) {
    console.log(`  Chunk ${i}: ${Buffer.byteLength(moduleChunks[i], 'utf8')} bytes`);
}

// === Generate output files ===
const headerLines = lines.slice(0, wpStart);  // Everything before webpackBootstrap
const catchLines = lines.slice(catchLine);     // catch/finally from outer IIFE
const outputs = [];

// --- pe_main.js (header + first module chunk + catch/finally) ---
let mainJs = '';
mainJs += headerLines.join('\n') + '\n';
mainJs += '\nglobalThis.__webpack_modules__ = {};\n\n';
mainJs += moduleChunks[0];
mainJs += '\n' + catchLines.join('\n') + '\n';
fs.writeFileSync(inputPath, mainJs);
outputs.push({ name: 'pe_main.js', content: mainJs });

// --- pe_main_modules_N.js ---
for (let i = 1; i < moduleChunks.length; i++) {
    let chunkJs = '';
    chunkJs += `// pe_main_modules_${i}.js\n`;
    chunkJs += '(() => {\n';
    chunkJs += moduleChunks[i];
    chunkJs += '})();\n';
    const chunkPath = path.resolve(__dirname, `pe_main_modules_${i}.js`);
    fs.writeFileSync(chunkPath, chunkJs);
    outputs.push({ name: `pe_main_modules_${i}.js`, content: chunkJs });
}

// --- pe_main_entry.js ---
let entryJs = '';
entryJs += '// pe_main_entry.js - webpack runtime + entry point\n';
entryJs += '(() => {\n';
entryJs += 'try {\n\n';

// Webpack bootstrap IIFE
entryJs += lines.slice(wpStart, wpStart + 2).join('\n') + '\n';
// Use global module map instead of local
entryJs += '/******/ \tvar __webpack_modules__ = globalThis.__webpack_modules__;\n';
// Webpack runtime (module cache, require, helpers)
entryJs += lines.slice(modulesEnd + 1, entryExports).join('\n') + '\n';
// Entry point code
entryJs += lines.slice(entryExports, wpEnd + 1).join('\n') + '\n';

entryJs += '\n} catch (error) {\n';
entryJs += '\ttry { LOG(`[ENTRY] Error: ${error}`); } catch(e) {}\n';
entryJs += '\ttry { LOG("[ENTRY] stack: " + error.stack); } catch(e) {}\n';
entryJs += '\ttry { uwrite64(_marker_surface + 0x3F00n, 0x4552524f52454545n); } catch(e) {}\n';
entryJs += '} finally {\n';
entryJs += '\ttry { uwrite64(_marker_surface + 0x3F00n, 0x4444444444444444n); } catch(e) {}\n';
entryJs += '\ttry { Native.callSymbol("sleep", 0x7FFFFFFFn); } catch(e) {}\n';
entryJs += '}\n';
entryJs += '})();\n';

const entryPath = path.resolve(__dirname, 'pe_main_entry.js');
fs.writeFileSync(entryPath, entryJs);
outputs.push({ name: 'pe_main_entry.js', content: entryJs });

// === Report ===
console.log('\n=== OUTPUT FILES ===');
for (const out of outputs) {
    const size = Buffer.byteLength(out.content, 'utf8');
    const lns = out.content.split('\n').length;
    let syntax = 'OK';
    try { new Function(out.content); } catch(e) { syntax = 'ERR: ' + e.message.split('\n')[0]; }
    console.log(`  ${out.name}: ${size} bytes, ${lns} lines, syntax: ${syntax}`);
}

console.log('\nEvaluate in order:');
for (let i = 0; i < outputs.length; i++) {
    console.log(`  ${i + 1}. ${outputs[i].name}`);
}
