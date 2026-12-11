const fs=require('fs');
const storeMap={};global.localStorage={getItem:k=>storeMap[k]??null,setItem:(k,v)=>{storeMap[k]=String(v)},removeItem:k=>{delete storeMap[k]}};
const dataTxt=fs.readFileSync('data/merged-v4.json','utf8');global.fetch=u=>Promise.resolve({ok:true,text:()=>Promise.resolve(dataTxt)});
const S=require('../vercel-site/js/store.js');require('../vercel-site/js/search.js');require('../vercel-site/js/advisor.js');
const Chat=require('../vercel-site/js/chat.js');
const strip=h=>String(h||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
(async()=>{await S.loadKnowledge();
const cases=[
 ['Q1','اغلى نظام فاتوره',t=>t.includes('2,847')&&t.includes('1,697')&&!t.includes('Indigo Open 5')],
 ['Q2a','أرخص باقة موبايل',t=>t.length>40],
 ['Q3','عايز اشترك في تليفونت',t=>/موقوف|مش متاح|البديل/.test(t)&&t.includes('342')],
 ['Q4','قارن بين وان هوم سوبر 2400 وسوبر 250',t=>t.includes('421.83')&&t.includes('450.30')],
 ['Q5','سعر الموظفين جولد 600',t=>t.includes('452.41')&&!t.includes('375.93')],
 ['Q6','سعر النمر 200',t=>t.includes('مش لاقي باقة بالاسم ده')],
 ['Q7','عايز نت موبايل بس من غير مكالمات',t=>t.includes('Nitro')||t.includes('نيترو')],
 ['Q8','باقات WE Air',t=>t.includes('370.18')||t.includes('WE Air')],
 ['Q9','معايا 500 جنيه وعايز 480 جيجا للبيت',t=>t.includes('مفيش باقة')||t.includes('5,768.40')],
 ['Q10','هوم انترنت',t=>t.includes('SUPER 100')||t.includes('171')],
 ['Q11','سعر اجدع',t=>['15.00','19.00','22.50','30.00','44.00'].every(x=>t.includes(x))],
 ['Q12','كود إلغاء نيترو إكس',t=>t.includes('990')&&t.includes('قيد التأكيد')],
 ['Q13','عايز نت من غير خط أرضي',t=>t.includes('WE Air')],
 ['Q14','سعر رحلة للقمر',t=>t.includes('المعلومة دي مش موجودة عندي في المصادر المتاحة حاليًا، ومش هقدر أأكدها لك')&&!t.includes('مش لاقي باقة')],
 ['Q15','سعر دويتو 299',t=>/موقوف|مرجعي|مش متاح للبيع/.test(t)||t.includes('299')],
];
let pass=0;
for(const [id,q,fn] of cases){
  const r=Chat.answer(S,q,{});
  const t=strip(r.html);
  const ok=fn(t);
  if(ok)pass++;
  console.log((ok?'PASS':'FAIL'),id,q,'::',t.slice(0,150));
}
console.log('P3 15-case engine: '+pass+'/15');
})();
