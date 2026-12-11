const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const os=require('node:os');const path=require('node:path');const crypto=require('node:crypto');const {spawnSync}=require('node:child_process');
test('release assets exactly match verified source and have valid SHA256 checksums',t=>{
 const output=fs.mkdtempSync(path.join(os.tmpdir(),'map-release-'));t.after(()=>fs.rmSync(output,{recursive:true,force:true}));
 const result=spawnSync('python3',['scripts/package-release.py','--output',output],{encoding:'utf8'});assert.equal(result.status,0,result.stderr);
 for(const name of ['main.js','manifest.json','styles.css','README.md'])assert(fs.readFileSync(path.join(output,name)).equals(fs.readFileSync(name)));
 for(const line of fs.readFileSync(path.join(output,'SHA256SUMS'),'utf8').trim().split('\n')){const [expected,name]=line.split('  ');assert.equal(crypto.createHash('sha256').update(fs.readFileSync(path.join(output,name))).digest('hex'),expected);}
 const inspect=spawnSync('python3',['-c',`import zipfile,json;z=zipfile.ZipFile(${JSON.stringify(path.join(output,'MAPcalender-'+JSON.parse(fs.readFileSync('manifest.json')).version+'.zip'))});assert z.testzip() is None;assert json.loads(z.read('map-calendar/manifest.json'))['version']==${JSON.stringify(JSON.parse(fs.readFileSync('manifest.json')).version)};assert 'docs/SYNC.md' in z.namelist();assert all('sync-local-' not in n for n in z.namelist())`],{encoding:'utf8'});assert.equal(inspect.status,0,inspect.stderr);
});
