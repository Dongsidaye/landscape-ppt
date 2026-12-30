const post=(url,payload)=>fetch('api/'+url,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});

// Check and deliver exactly the same revision, including pending edits.
export async function deliverySnapshot(source,target) {
  const deck=structuredClone(source);
  const res=await post('preflight-delivery',{deck,target});
  const report=await res.json();
  if(!report.ok) throw new Error(report.errors?.slice(0,4).join('\n')||report.error);
  const messages=[...report.warnings];
  if(report.notes) messages.push('交付中包含讲稿，请确认收件人可查看。');
  if(target==='netlify') messages.push('即将公开发布网页，已排除讲稿、台账和内部改稿记录。');
  if(messages.length && !confirm(['将交付 '+report.pages+' 页，跳过 '+report.hidden+' 个隐藏页。',...messages.slice(-8),'继续交付？'].join('\n')))
    throw new Error('已取消交付');
  return deck;
}
export async function downloadWeb(source) {
  const deck=await deliverySnapshot(source,'web');
  const res=await post('publish/web-bundle',{deck});
  if(!res.ok) throw new Error((await res.json()).error || '打包失败');
  await download(res,(deck.meta?.title||'景观方案')+'_网页汇报.zip');
}
export async function downloadProject(deck,url='export-bundle') {
  const res=await post(url,{deck});
  if(!res.ok) throw new Error((await res.json()).error || '打包失败');
  const name=res.headers.get('Content-Disposition')?.split("''")[1];
  await download(res,name ? decodeURIComponent(name) : '工程.lppt');
}
async function download(res,name) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(await res.blob());
  a.download=name;
  a.click();
  setTimeout(()=>URL.revokeObjectURL(a.href),1000);
}
