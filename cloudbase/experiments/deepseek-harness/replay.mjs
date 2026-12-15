import { Readable } from 'node:stream';

// Deterministic transport fixtures. No downloaded page, model generation or
// evidence of a live post is implied. The production parser handles the HTML.
export function replay() {
  const page = 'https://www.douyin.com/video/replay-rad-519';
  const phrase = '遍身罗绮者，不是养蚕人';
  const completion = result => Response.json({status:'completed',output:[{
    type:'message',role:'assistant',content:[{type:'output_text',text:JSON.stringify(result)}]
  }]});
  return {
    async fetch(url,options) {
      const body = JSON.parse(options.body);
      if (url.endsWith('/v1/tools/search')) {
        return Response.json({results:body.query.includes('起舞') ? [{url:page,title:'模拟页面'}] : []});
      }
      const task = body.text.format.name;
      if (task === 'plan') return completion({
        needsSearch:true,focus:'同一场景中的不同文案',criteria:['区分文案和评论'],exclusions:['相同引文'],
        queries:[],summary:'核对用词',requireImages:false,requireComments:false,targetPlatforms:['抖音'],
        matches:[],directions:[{kind:'same',hypothesis:'核对场景',query:'人民大会堂前起舞 文案'}]
      });
      if (task !== 'assess') throw Error('Unexpected request');
      const data = JSON.parse(body.input[0].content[0].text);
      return completion({findings:data.pages.map(p => ({
        url:p.url,relation:'same_method',matchKind:'same',eventKey:'fixture-original',
        isOriginal:true,originalUrl:'',evidence:phrase,commentEvidence:'',imageMatch:false,
        reason:'同一条目录记录，仅作对照',catalogIds:['RAD-519'],title:'模拟页面'
      })),queries:[],leads:data.pages.map(p=>({kind:'variant',hypothesis:'核对其他措辞',query:'同场景 其他诗句',url:p.url,evidence:phrase}))});
    },
    inspector:{
      lookup:async () => [{address:'93.184.216.34',family:4}],
      request:async url => {
        const response = Readable.from([Buffer.from('<article>模拟作品页文案「'+phrase+'」<div class="comments">模拟评论</div></article>')]);
        response.statusCode = url.href === page ? 200 : 403;
        response.headers = {'content-type':'text/html;charset=utf-8'};
        return response;
      }
    }
  };
}
