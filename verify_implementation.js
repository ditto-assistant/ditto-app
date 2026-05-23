// Simple verification script to check file structure
const fs = require('fs');
const path = require('path');

const files = [
  'src/hooks/useModelsSync.tsx',
  'src/hooks/useModelsSync.test.tsx',
  'src/components/ui/VirtualizedList.tsx',
  'src/components/ui/VirtualizedList.test.tsx',
  'src/components/model-preferences/ModelPreferencesModal.tsx',
  'src/components/model-preferences/ModelList.tsx',
];

console.log('Verifying implementation files...\n');

let allValid = true;

files.forEach(file => {
  const fullPath = path.join(__dirname, file);
  try {
    const content = fs.readFileSync(fullPath, 'utf8');
    
    // Check for basic syntax issues
    const issues = [];
    
    // Check for unclosed braces (basic check)
    const openBraces = (content.match(/{/g) || []).length;
    const closeBraces = (content.match(/}/g) || []).length;
    if (openBraces !== closeBraces) {
      issues.push(`Brace mismatch: ${openBraces} open, ${closeBraces} close`);
    }
    
    // Check for unclosed parentheses (basic check)
    const openParens = (content.match(/\(/g) || []).length;
    const closeParens = (content.match(/\)/g) || []).length;
    if (openParens !== closeParens) {
      issues.push(`Parenthesis mismatch: ${openParens} open, ${closeParens} close`);
    }
    
    // Check for TypeScript/React specific patterns
    if (file.endsWith('.tsx')) {
      if (!content.includes('export')) {
        issues.push('Missing export statement');
      }
    }
    
    if (issues.length === 0) {
      console.log(`✅ ${file} - Valid`);
    } else {
      console.log(`⚠️  ${file} - Issues found:`);
      issues.forEach(issue => console.log(`   - ${issue}`));
      allValid = false;
    }
  } catch (err) {
    console.log(`❌ ${file} - Error: ${err.message}`);
    allValid = false;
  }
});

console.log('\n' + (allValid ? '✅ All files verified successfully!' : '⚠️  Some files have issues'));
process.exit(allValid ? 0 : 1);
