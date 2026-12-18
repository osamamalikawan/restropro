// restore-web.js  — undo an interrupted `npm run build:desktop` so the repo is the WEB app again.
// Run from the repo root:   node restore-web.js <last-good-commit>
// <last-good-commit> = a commit from BEFORE the desktop swap got committed (see steps in chat).
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const good = process.argv[2];
const walk = (d, o = []) => {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const f = path.join(d, e.name);
    e.isDirectory() ? walk(f, o) : o.push(f);
  }
  return o;
};

// 1. API routes + signup back in place
for (const [bak, dest] of [['.api-backup', 'app/api'], ['.signup-backup', 'app/signup']]) {
  if (fs.existsSync(bak) && !fs.existsSync(dest)) { fs.renameSync(bak, dest); console.log(`moved ${bak} -> ${dest}`); }
  else if (fs.existsSync(bak)) console.log(`SKIP ${bak}: ${dest} already exists`);
}

// 2. web page/layout files that were overwritten by their *.desktop.tsx copy
for (const desk of walk('app').filter((f) => /\.desktop\.tsx$/.test(f))) {
  const real = desk.replace(/\.desktop\.tsx$/, '.tsx');
  if (fs.existsSync(real + '.webbak')) {
    fs.copyFileSync(real + '.webbak', real); fs.unlinkSync(real + '.webbak');
    console.log(`restored ${real} from .webbak`);
  } else if (good) {
    try {
      execSync(`git checkout ${good} -- "${real.split(path.sep).join('/')}"`, { stdio: 'pipe' });
      console.log(`restored ${real} from ${good}`);
    } catch { console.log(`!! could not restore ${real} from ${good}`); }
  } else console.log(`!! ${real} still the desktop copy (pass a good commit)`);
}

// 3. web next.config.js (no output:'export')
if (fs.existsSync('next.config.js.bak-rp')) {
  fs.copyFileSync('next.config.js.bak-rp', 'next.config.js');
  console.log('restored next.config.js');
}
console.log('\nDone. Now: npm run build   (must pass), then commit + push.');
