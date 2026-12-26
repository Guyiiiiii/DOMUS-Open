import {mkdirSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {basename,dirname,join} from 'node:path'
import {tmpdir} from 'node:os'

// Start each suite with an empty configuration. Never pick up live integrations.
for(const name of Object.keys(process.env)){
 if(name.startsWith('DOMUS_OPEN_'))delete process.env[name]
}
const parent=realpathSync(tmpdir())
export const sandbox=mkdtempSync(join(parent,'domus-open-'))
process.env.DOMUS_OPEN_DATA=sandbox
mkdirSync(join(sandbox,'config'),{mode:0o700})
process.on('exit',()=>{
 if(dirname(sandbox)===parent&&/^domus-open-[a-z0-9]{6}$/i.test(basename(sandbox))&&realpathSync(sandbox)===sandbox)
  rmSync(sandbox,{recursive:true,force:true})
})
