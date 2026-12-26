import {notices,onwarn} from './tools/frontend.mjs'

export default {
 envDir:false,
 publicDir:false,
 build:{rolldownOptions:{onwarn}},
 plugins:[{name:'client-notices',transformIndexHtml:html=>html.replace('</body>',notices()+'</body>')}]
}
