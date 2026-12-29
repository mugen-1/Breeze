const {check,eq}=require('./helpers/assert');
const {load,wait}=require('./helpers/sandbox');
const {makeDoc,El}=require('./helpers/dom');
const {makeTreeDoc}=require('./helpers/tree-dom');
const {adminMe}=require('./helpers/me');
const fs=require('fs'),path=require('path');
const html=fs.readFileSync(path.join(__dirname,'../../admin.html'),'utf8');
const css=fs.readFileSync(path.join(__dirname,'../../css/admin.css'),'utf8');
const section=html.match(/<section id="view-reviews"[\s\S]*?<\/section>/)[0];
const navViews={dashboard:'view-dashboard',products:'tab-products',orders:'tab-orders',statistics:'view-statistics',users:'view-users',reviews:'view-reviews',blacklist:'view-blacklist'};
function freeze(v){if(v&&typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);}return v;}
const VISIBLE=freeze({id:51,user:{displayName:'Reviewer <script>'},product:{name:'Product <img>',imageUrl:'img/ao1.png'},rating:4,
  comment:'Full comment <b>text</b> '+('Long comment. '.repeat(25)),createdAt:'2026-10-14T13:32:00Z',updatedAt:'2026-10-15T01:00:00Z',
  variant:{id:71,size:'M lúc mua',color:'Đen lúc mua'},verifiedPurchase:true,status:'visible',images:[{url:'/review-images/'+ 'a'.repeat(32)+'.webp'}]});
const HIDDEN=freeze({...VISIBLE,id:52,user:{displayName:'Other reviewer'},rating:2,comment:null,verifiedPurchase:false,status:'hidden',images:[],product:{name:'Other product'}});
const response=(data,status=200)=>({ok:status>=200&&status<300,status,json:async()=>data});
function setup(){
  const doc=makeDoc(),get=id=>doc.getElementById(id),calls=[],requests=[],writes=[];
  const state={rows:[VISIBLE,HIDDEN],pending:[]};
  const navs=Object.keys(navViews).map((name,i)=>{const el=El('button');el.setAttribute('data-nav',name);if(!i)el.classList.add('active');el.focus=()=>{doc.activeElement=el;};return el;});
  doc._qsa['.adm-nav-item']=navs;navs.forEach(el=>doc._qs['.adm-nav-item[data-nav="'+el.getAttribute('data-nav')+'"]']=el);
  const qs=doc.querySelector;doc.querySelector=s=>s==='.adm-nav-item.active'?navs.find(el=>el.classList.contains('active')):qs(s);
  for(const id of ['admin-review-detail-close','admin-review-confirm-cancel','admin-review-confirm-ok','admin-review-confirm-modal'])get(id).focus=()=>{doc.activeElement=get(id);};
  const create=doc.createElement;doc.createElement=tag=>{const el=create(tag);el.focus=()=>{doc.activeElement=el;};return el;};
  const body=get('admin-reviews-body'),replace=body.replaceChildren,append=body.appendChild;
  function connect(el,on){el.isConnected=on;el.children.forEach(child=>connect(child,on));}
  body.replaceChildren=(...nodes)=>{body.children.forEach(el=>connect(el,false));replace(...nodes);nodes.forEach(el=>connect(el,true));};
  body.appendChild=el=>{append(el);connect(el,true);return el;};
  const i18n=load('i18n.js').win.__i18n;i18n.current='vi';let auth;
  function reviewResponse(url,opts={}){
    const parsed=new URL(url,'http://test'),id=Number(parsed.pathname.split('/')[4]);
    if(opts.method==='PATCH'){
      if(state.failMutation)return response({message:'PRIVATE_STACK'},500);
      const body=JSON.parse(opts.body);state.rows=state.rows.map(r=>r.id===id?{...r,status:body.isHidden?'hidden':'visible'}:r);
      return response({id,isHidden:body.isHidden});
    }
    if(id){if(state.failDetail)return response({},500);return response({...state.rows.find(r=>r.id===id),comment:'Full API detail <script>',privateToken:'NEVER-RENDER'});}
    if(state.failList)return response({},500);
    const status=parsed.searchParams.get('status'),rows=state.rows.filter(r=>status==='all'||r.status===status);
    const totalPages=Math.ceil(rows.length/20),page=Math.min(Number(parsed.searchParams.get('page')),Math.max(totalPages,1));
    return response({page,limit:20,total:rows.length,totalPages,reviews:rows.slice((page-1)*20,page*20)});
  }
  const r=load('admin.js',{doc,deps:['routes.js','utils-format.js','utils-i18n.js','order-shipping.js','order-payment.js','business-report-csv.js','admin-reviews.js'],
    globals:{localStorage:{getItem:()=>null,setItem:(...x)=>writes.push(x)},sessionStorage:{setItem:(...x)=>writes.push(x)},setTimeout:()=>0,clearTimeout(){},confirm(){throw Error('native confirm');},fetch:async url=>{calls.push(url);return response([]);}},
    window:{__i18n:i18n,AuthHelper:{onChange(fn){auth=fn;},apiFetch:async(url,opts)=>{
      calls.push(url);requests.push({url,opts});
      if(url.startsWith('/api/admin/reviews')){
        const kind=opts?.method==='PATCH'?'Mutation':/reviews\/\d+$/.test(url)?'Detail':'List';
        if(state['defer'+kind])return new Promise(resolve=>state.pending.push({url,release(data){resolve(data?response(data):reviewResponse(url,opts));}}));
        return reviewResponse(url,opts);
      }
      if(url==='/api/me')return response(adminMe());if(/order-status|top-products/.test(url))return response([]);
      return response({orders:[],products:[],users:[],items:[],total:0,total_pages:1,current:{},previous:{},dailyRevenue:[]});
    }}}});
  doc.fire('DOMContentLoaded');
  return {...r,get,navs,calls,requests,writes,state,i18n,login:user=>auth(user),api:r.win.BreezeAdminReviews};
}
const allText=el=>el.textContent+(el.children||[]).map(allText).join('');
const rows=r=>r.get('admin-reviews-body').children;
const buttons=row=>row.children[7].children[0].children;
const field=(r,key)=>r.get('admin-review-detail-fields').children.find(el=>el.children[0]?.textContent===r.i18n.t(key))?.children[1];
const mutations=r=>r.requests.filter(x=>x.opts?.method==='PATCH');
const lists=r=>r.calls.filter(url=>url.startsWith('/api/admin/reviews?'));
function key(el,key,extra={}){let prevented=false;el.fire('keydown',{key,...extra,preventDefault(){prevented=true;}});return prevented;}
const REPLY={id:7,content:'Dòng một\nDòng hai',repliedAt:'2026-12-20T03:04:00Z',author:{displayName:'Nhân viên A',role:'staff',deleted:false},canManage:true};
const own=(over={})=>({...REPLY,...over});
const boss=(over={})=>own({id:8,content:'Của quản trị',repliedAt:'2026-12-21T05:06:00Z',author:{displayName:'Quản trị B',role:'admin',deleted:false},...over});
const replyModals=html.slice(html.indexOf('<div class="modal-backdrop adm-review-modal" id="admin-review-detail-modal"'),html.indexOf('<!-- Modal đổi mật khẩu'));
async function openReply(replies,{status='visible',detailFails=false}={}){
  const doc=makeTreeDoc(section+replyModals),get=id=>doc.getElementById(id),el=name=>get('admin-review-reply-'+name);
  const i18n=load('i18n.js').win.__i18n;i18n.current='vi';
  const state={detailFails,review:{...VISIBLE,status,isHidden:status==='hidden',replies},calls:[],pending:[]};
  doc.body.classList.add('adm-authed');
  const track=node=>{if(node.nodeType===1){node.focus=()=>{if(!node.disabled)doc.activeElement=node;};node.children.forEach(track);}};
  track(doc.body);
  const create=doc.createElement;doc.createElement=tag=>{const node=create(tag);track(node);return node;};
  const r=load('admin-reviews.js',{doc,deps:['utils-i18n.js'],globals:{confirm(){throw Error('native confirm');}},window:{__i18n:i18n,AuthHelper:{apiFetch:(url,opts)=>{
    state.calls.push({url,method:(opts&&opts.method)||'GET',body:opts&&opts.body});
    if(/\/replies(\/\d+)?$/.test(url))return new Promise(resolve=>state.pending.push((data,code)=>resolve(response(data,code))));
    if(/reviews\/\d+$/.test(url))return Promise.resolve(state.detailFails?response({},500):response({...state.review,id:Number(url.split('/').pop())}));
    return Promise.resolve(response({page:1,limit:20,total:2,totalPages:1,reviews:[{...VISIBLE,status},HIDDEN]}));
  }}}});
  doc.fire('DOMContentLoaded');
  const api=r.win.BreezeAdminReviews,modal=get('admin-review-detail-modal'),list=()=>el('list');
  const item=id=>list().querySelector('li[data-reply-id="'+id+'"]');
  const h={r,doc,get,el,state,i18n,api,modal,item,
    open:async(index=0)=>{doc.querySelectorAll('[data-admin-review-action="detail"]')[index].click();await wait();},
    block:()=>get('admin-review-reply'),isOpen:()=>modal.classList.contains('open'),
    ids:()=>list().querySelectorAll('li').map(x=>Number(x.getAttribute('data-reply-id'))),
    part:(id,name)=>{const node=item(id).querySelector('.adm-review-reply-'+name);return node&&node.textContent;},
    btn:(id,action)=>item(id).querySelector('[data-reply-action="'+action+'"]'),
    acts:id=>item(id).querySelectorAll('[data-reply-action]').map(x=>x.getAttribute('data-reply-action')),
    compose:()=>!el('compose').hidden,note:()=>!el('note').hidden,
    type(value){el('input').value=value;el('input').fire('input');},
    edit(id,value){const input=h.btn(id,'input');input.value=value;input.fire('input');},
    writes:()=>state.calls.filter(c=>c.method!=='GET'),lists:()=>state.calls.filter(c=>c.url.includes('?')).length,
    answer:async(data,code)=>{state.pending.shift()(data,code);await wait();},
    key:(name,extra)=>key(modal,name,extra),
    lang(value){i18n.current=value;doc.fire('langchange');},
    focus:()=>{const a=doc.activeElement,li=a&&a.closest('li');return !a?null:li?li.getAttribute('data-reply-id')+':'+a.getAttribute('data-reply-action'):a.id.replace('admin-review-reply-','');}};
  await api.load(1);await h.open();
  return h;
}
const CLOSE='admin-review-detail-close';
const WRITE=(method,content,id)=>({url:'/api/admin/reviews/51/replies'+(id?'/'+id:''),method,body:content===undefined?undefined:JSON.stringify({content})});
async function replyTests(){
  const css2=fs.readFileSync(path.join(__dirname,'../../css/admin-review-reply.css'),'utf8');
  const source=fs.readFileSync(path.join(__dirname,'../admin-reviews.js'),'utf8');
  check('CSS phản hồi nạp ngay sau admin-notifications.css',html.includes('<link rel="stylesheet" href="css/admin-notifications.css">\n    <link rel="stylesheet" href="css/admin-review-reply.css">'.replace(/\n/g,html.includes('\r\n')?'\r\n':'\n')));
  check('CSS phản hồi chỉ dùng token màu',!/#[0-9a-f]{3,8}\b|rgba?\(/i.test(css2.replace(/#admin-review-detail-images/g,''))&&/min-height: 44px/.test(css2)&&/focus-visible/.test(css2));
  check('tiêu đề khối ảnh dùng chung quy tắc với tiêu đề khối phản hồi',/#admin-review-detail-images h4,\r?\n\.adm-review-reply h4 \{[^}]*color: var\(--c-ink\) !important/.test(css2));
  check('khối phản hồi: mặc định ẩn, sau khối ảnh, ô nhập có label và giới hạn, lỗi role=alert',/id="admin-review-reply"[^>]* hidden>/.test(replyModals)&&
    replyModals.indexOf('admin-review-gallery')<replyModals.indexOf('id="admin-review-reply"')&&/<label for="admin-review-reply-input"/.test(replyModals)&&
    /<textarea id="admin-review-reply-input"[^>]*maxlength="1000"/.test(replyModals)&&/id="admin-review-reply-error"[^>]*role="alert"/.test(replyModals));
  check('thứ tự khối: tiêu đề, danh sách, dòng đang ẩn, ô nhập mới',['reply-title','reply-list','reply-note','reply-compose'].map(x=>replyModals.indexOf('id="admin-review-'+x+'"')).every((x,i,a)=>x>0&&(!i||x>a[i-1])));
  check('không innerHTML, không confirm() của trình duyệt',!/innerHTML|insertAdjacentHTML|\bconfirm\(/.test(source));
  check('role chỉ lấy từ author.role để hiện nhãn, không so sánh role',(source.match(/\w+\.role\b/g)||[]).every(x=>x==='author.role')&&!/\.role\s*[!=]=|'staff'|'admin'/.test(source));
  check('không còn code kiểu một phản hồi',!/\.reply\b|\/reply'/.test(source));

  let h=await openReply([]);
  eq('danh sách rỗng, đang hiện: không có ul, chỉ có ô nhập mới',[h.block().hidden,h.block().querySelector('ul'),h.compose(),h.note()],[false,null,true,false]);
  eq('nhãn nút gửi, bộ đếm',[h.el('submit').textContent,h.el('count').textContent],['Gửi phản hồi','0 / 1000']);
  const empty=['',' ','\n \t '].map(v=>{h.type(v);return h.el('submit').disabled;});
  eq('rỗng / toàn khoảng trắng: nút gửi bị khoá',empty,[true,true,true]);
  h.el('submit').fire('click');eq('nút bị khoá không gửi gì',h.writes().length,0);
  h.type('Đ'.repeat(1001));check('1001 ký tự bị khoá',h.el('submit').disabled);
  h.type(' '+'Đ'.repeat(1000)+' ');check('1000 ký tự sau trim được gửi',!h.el('submit').disabled);
  const listBefore=h.lists();
  h.type('  Cảm ơn bạn ');eq('bộ đếm theo chữ đang gõ',h.el('count').textContent,'13 / 1000');
  h.el('submit').fire('click');h.el('submit').fire('click');
  eq('gửi: đúng method, URL, body; bấm đúp chỉ 1 request',h.writes(),[WRITE('POST','Cảm ơn bạn')]);
  check('đang gửi: khoá ô nhập, nút gửi và nút Đóng',h.el('input').disabled&&h.el('submit').disabled&&h.get(CLOSE).disabled&&h.block().getAttribute('aria-busy')==='true');
  check('đang gửi: focus ở trong modal',h.modal.contains(h.doc.activeElement)&&h.key('Tab')&&h.modal.contains(h.doc.activeElement));
  h.key('Escape');h.get(CLOSE).fire('click');h.modal.fire('click',{target:h.modal});
  check('đang gửi: Escape, nút Đóng, bấm nền không đóng modal',h.isOpen());
  await h.api.load(1);eq('đang gửi: không tải lại danh sách',h.lists(),listBefore);
  await h.answer({replies:[own({content:'Bản của server'})]},201);
  eq('gửi xong: vẽ lại từ dữ liệu server',[h.ids(),h.part(7,'content'),h.item(7).querySelector('.pill').textContent,h.part(7,'date'),h.acts(7)],[[7],'Bản của server','Staff','20/12/2026 - 10:04',['edit','delete']]);
  eq('gửi xong: ô nhập mới vẫn hiện, trống, bộ đếm về 0, mở khoá, không gọi lại danh sách',[h.compose(),h.el('input').value,h.el('count').textContent,h.el('submit').disabled,h.get(CLOSE).disabled,h.lists()],[true,'','0 / 1000',true,false,listBefore]);
  eq('gửi xong: focus ô nhập mới',h.focus(),'input');

  h=await openReply([own(),boss()]);
  eq('nhiều phản hồi: ul, đúng thứ tự server trả, ô nhập mới ở cuối',[h.block().querySelectorAll('ul').length,h.ids(),h.compose()],[1,[7,8],true]);
  const pills=()=>h.block().querySelectorAll('.pill').map(x=>x.textContent);
  eq('nhãn vai trò bằng chữ, khác class',[pills(),h.block().querySelectorAll('.pill').map(x=>x.className)],[['Staff','Admin'],['pill role-staff','pill role-admin']]);
  eq('dòng đầu: chỉ có nhãn vai trò và thời gian',h.item(8).children[0].children.map(x=>x.textContent),['Admin','21/12/2026 - 12:06']);
  eq('nội dung giữ xuống dòng',h.part(7,'content'),REPLY.content);
  check('CSS nội dung giữ xuống dòng, không tràn ngang; không còn quy tắc cho tên',/\.adm-review-reply-content \{[^}]*white-space: pre-wrap;[^}]*overflow-wrap: anywhere/.test(css2)&&!css2.includes('adm-review-reply-author'));
  const aria=()=>[7,8].flatMap(id=>['edit','delete'].map(a=>h.btn(id,a).getAttribute('aria-label')));
  eq('aria-label kèm vai trò người trả lời',aria(),['Sửa phản hồi của Staff','Xóa phản hồi của Staff','Sửa phản hồi của Admin','Xóa phản hồi của Admin']);
  const everything=()=>{const seen=[],walk=node=>{if(node.nodeType===3)seen.push(node.textContent);else{(Array.isArray(node.attributes)?node.attributes.map(a=>a.value):Object.values(node.attributes||node.attrs||node._attrs||{})).forEach(v=>seen.push(String(v&&v.value!==undefined?v.value:v)));seen.push(String(node.textContent),String(node.value||''));}(node.childNodes||node.children||[]).forEach(walk);};walk(h.block());return seen.join('|');};
  const nameless=()=>!/Nhân viên A|Quản trị B|Tài khoản đã xóa|Deleted account/.test(everything());
  check('bộ quét thấy được cả aria-label',everything().includes('Sửa phản hồi của Staff'));
  check('tên có trong API nhưng không xuất hiện ở đâu trong khối',nameless());
  h.btn(7,'edit').click();check('đang sửa: không có tên',nameless());h.btn(7,'cancel').click();
  h.btn(8,'delete').click();check('đang hỏi xoá: không có tên',nameless());h.btn(8,'cancel').click();
  h.lang('en');
  eq('tiếng Anh: nhãn vai trò giữ nguyên, aria-label và nút đổi',[pills(),aria()[0],aria()[3],h.btn(7,'edit').textContent],[['Staff','Admin'],'Edit reply by Staff','Delete reply by Admin','Edit']);
  check('tiếng Anh: không có tên',nameless());
  h=await openReply([own({author:{displayName:'Nhân viên A',role:'staff',deleted:true}}),boss({author:{displayName:null,role:'admin',deleted:true}}),own({id:9,author:{displayName:null,role:'staff',deleted:false}})]);
  eq('tài khoản đã xoá hoặc thiếu tên: chỉ nhãn vai trò và thời gian',h.ids().map(id=>h.item(id).children[0].children.map(x=>x.textContent)),[['Staff','20/12/2026 - 10:04'],['Admin','21/12/2026 - 12:06'],['Staff','20/12/2026 - 10:04']]);
  check('tài khoản đã xoá: không có tên, không có chữ "Tài khoản đã xóa"',nameless());
  eq('aria-label của tài khoản đã xoá',h.btn(7,'edit').getAttribute('aria-label'),'Sửa phản hồi của Staff');
  h=await openReply([own({author:{displayName:'X',role:'toString',deleted:false}}),own({id:9,author:undefined})]);
  eq('vai trò lạ hoặc thiếu author: không có nhãn, không vỡ',[h.block().querySelectorAll('.pill').length,h.ids()],[0,[7,9]]);
  eq('vai trò lạ: dòng đầu chỉ có thời gian, nút không có aria-label và dùng chữ có sẵn',h.ids().map(id=>[h.item(id).children[0].children.map(x=>x.textContent),...['edit','delete'].flatMap(a=>[h.btn(id,a).getAttribute('aria-label')??null,h.btn(id,a).textContent])]),[7,9].map(()=>[['20/12/2026 - 10:04'],null,'Sửa',null,'Xóa']));
  h.btn(7,'edit').click();eq('vai trò lạ: nút Sửa vẫn mở ô sửa',h.acts(7),['input','save','cancel']);h.btn(7,'cancel').click();
  h.btn(9,'delete').click();eq('vai trò lạ: nút Xóa vẫn hỏi xoá',h.acts(9),['confirm','cancel']);
  check('không đọc tên hay trạng thái tài khoản của người trả lời',!/author\.(displayName|deleted)/.test(source));

  h=await openReply([own(),boss({canManage:false}),own({id:9,canManage:undefined}),own({id:10,canManage:'true'}),own({id:11,canManage:1}),boss({id:12})]);
  eq('canManage khác nhau trong cùng danh sách: chỉ đúng true mới có nút, không theo role',h.ids().map(id=>h.acts(id)),[['edit','delete'],[],[],[],[],['edit','delete']]);

  h=await openReply([own()]);
  h.type('Tôi gõ sau');h.el('submit').click();
  await h.answer({replies:[own(),boss({content:'Người khác gửi trước',canManage:false}),own({id:9,content:'Tôi gõ sau'})]},201);
  eq('người khác gửi trước: hiện cả hai, phản hồi của mình nằm dưới',h.ids().map(id=>h.part(id,'content')),[REPLY.content,'Người khác gửi trước','Tôi gõ sau']);

  h=await openReply([],{status:'hidden'});
  eq('rỗng, đang ẩn: không ul, không ô nhập, chỉ có dòng giải thích',[h.block().querySelector('ul'),h.compose(),h.note(),h.el('note').textContent],[null,false,true,'Đánh giá đang ẩn nên không thể trả lời']);
  h=await openReply([own(),boss({canManage:false})],{status:'hidden'});
  eq('đánh giá ẩn có phản hồi: không ô nhập, không Sửa, có Xóa theo canManage',[h.compose(),h.note(),h.acts(7),h.acts(8)],[false,true,['delete'],[]]);
  h.btn(7,'delete').click();h.btn(7,'confirm').click();await h.answer({replies:[]});
  eq('xoá phản hồi của đánh giá ẩn: còn dòng giải thích, focus về nút Đóng',[h.ids(),h.block().querySelector('ul'),h.note(),h.focus()],[[],null,true,CLOSE]);

  h=await openReply([own(),own({id:9,content:'Lần hai'})]);
  h.btn(9,'edit').click();
  eq('đang sửa: ngay trong phản hồi đó, có nội dung cũ, Lưu và Hủy, focus ô nhập của nó, ẩn ô nhập mới',[h.acts(9),h.btn(9,'input').value,h.btn(9,'save').textContent,h.item(9).querySelector('.adm-review-reply-content'),h.focus(),h.compose()],[['input','save','cancel'],'Lần hai','Lưu',null,'9:input',false]);
  eq('phản hồi còn lại giữ nguyên, nút bị khoá',[h.part(7,'content'),h.btn(7,'edit').disabled,h.btn(7,'delete').disabled],[REPLY.content,true,true]);
  const box=h.btn(9,'input');
  eq('ô sửa có label, giới hạn, bộ đếm, mô tả lỗi',[h.item(9).querySelector('label').getAttribute('for')===box.id,box.getAttribute('maxlength'),h.part(9,'count'),box.getAttribute('aria-describedby').split(' ').every(id=>!!h.get(id)),h.item(9).querySelector('.adm-review-reply-error').getAttribute('role')],[true,'1000','7 / 1000',true,'alert']);
  const locked=['Lần hai',' Lần hai\n','','  ','Đ'.repeat(1001),'Khác'].map(v=>{h.edit(9,v);return h.btn(9,'save').disabled;});
  eq('nút Lưu khoá khi y hệt / rỗng / quá 1000',locked,[true,true,true,true,true,false]);
  eq('bộ đếm của ô sửa',h.part(9,'count'),'4 / 1000');
  const callsBefore=h.state.calls.length;h.lang('en');
  eq('đổi ngôn ngữ khi đang sửa: chữ, trạng thái, focus giữ nguyên, nhãn đổi, không gọi API',[h.btn(9,'input').value,h.acts(9),h.focus(),h.btn(9,'save').textContent,h.btn(9,'save').disabled,h.state.calls.length],['Khác',['input','save','cancel'],'9:input','Save',false,callsBefore]);
  h.lang('vi');
  check('Escape khi đang sửa chỉ huỷ sửa',h.key('Escape')&&h.isOpen());
  eq('huỷ sửa: về nội dung cũ, focus nút Sửa của phản hồi đó, chưa gọi API',[h.part(9,'content'),h.focus(),h.compose(),h.writes().length],['Lần hai','9:edit',true,0]);
  h.key('Escape');check('Escape lần nữa đóng modal, xoá sạch khối',!h.isOpen()&&h.block().hidden&&h.ids().length===0);
  await h.open();h.btn(9,'edit').click();h.edit(9,'Bỏ đi');h.btn(9,'cancel').click();h.btn(9,'edit').click();
  eq('nút Hủy bỏ chữ đang gõ, sửa lại bắt đầu từ nội dung cũ',h.btn(9,'input').value,'Lần hai');
  h.edit(9,' Bản mới ');const save=h.btn(9,'save');save.fire('click');save.fire('click');
  eq('một người có 2 phản hồi: sửa đúng cái được chọn, bấm đúp chỉ 1 request',h.writes(),[WRITE('PUT','Bản mới',9)]);
  check('đang lưu: khoá ô nhập và mọi nút, giữ chữ',h.block().querySelectorAll('[data-reply-action]').every(x=>x.disabled)&&h.btn(9,'input').value===' Bản mới '&&h.get(CLOSE).disabled);
  h.key('Escape');eq('đang lưu: Escape không huỷ, không đóng',[h.isOpen(),h.acts(9)],[true,['input','save','cancel']]);
  await h.answer({replies:[own(),own({id:9,content:'Bản mới'})]});
  eq('lưu xong: theo dữ liệu server, focus nút Sửa của phản hồi đó',[h.ids().map(id=>h.part(id,'content')),h.focus(),h.get(CLOSE).disabled],[[REPLY.content,'Bản mới'],'9:edit',false]);
  h.btn(9,'edit').click();h.edit(9,'x');h.btn(9,'save').click();await h.answer({replies:[own({canManage:false}),own({id:9,content:'x',canManage:false})]});
  eq('lưu xong mà không còn nút Sửa: focus ô nhập mới',h.focus(),'input');

  h=await openReply([own(),own({id:9,content:'Lần hai'})]);
  h.btn(7,'delete').click();
  eq('hỏi xoá ngay trong phản hồi đó, focus nút Hủy, ẩn ô nhập mới',[h.acts(7),h.part(7,'question'),h.part(7,'content'),h.focus(),h.compose(),h.writes().length],[['confirm','cancel'],'Xóa phản hồi này?',REPLY.content,'7:cancel',false,0]);
  eq('phản hồi còn lại: nút bị khoá, không có câu hỏi',[h.btn(9,'edit').disabled,h.btn(9,'delete').disabled,h.part(9,'question')],[true,true,null]);
  check('không mở modal thứ hai',!h.get('admin-review-confirm-modal').classList.contains('open'));
  check('nút xác nhận được mô tả bằng câu hỏi',['confirm','cancel'].every(a=>h.btn(7,a).getAttribute('aria-describedby')===h.item(7).querySelector('.adm-review-reply-question').id));
  h.lang('en');eq('đổi ngôn ngữ khi đang hỏi xoá: giữ trạng thái và focus',[h.acts(7),h.part(7,'question'),h.focus()],[['confirm','cancel'],'Delete this reply?','7:cancel']);h.lang('vi');
  h.key('Escape');eq('Escape huỷ hỏi xoá, focus nút Xóa của phản hồi đó',[h.isOpen(),h.acts(7),h.focus()],[true,['edit','delete'],'7:delete']);
  h.btn(7,'delete').click();h.btn(7,'cancel').click();eq('nút Hủy: không gọi API',[h.acts(7),h.focus(),h.writes().length],[['edit','delete'],'7:delete',0]);
  const lists=h.lists();h.btn(7,'delete').click();const yes=h.btn(7,'confirm');yes.fire('click');yes.fire('click');
  eq('xoá: đúng phản hồi, đúng request, bấm đúp chỉ 1 request',h.writes(),[WRITE('DELETE',undefined,7)]);
  check('đang xoá: khoá nút Xóa và Hủy',h.btn(7,'confirm').disabled&&h.btn(7,'cancel').disabled);
  h.key('Escape');eq('đang xoá: Escape không huỷ, không đóng',[h.isOpen(),h.acts(7)],[true,['confirm','cancel']]);
  await h.answer({replies:[own({id:9,content:'Lần hai'})]});
  eq('xoá xong: còn phản hồi kia, focus ô nhập mới, không tải lại danh sách',[h.ids(),h.part(9,'content'),h.compose(),h.focus(),h.lists()],[[9],'Lần hai',true,'input',lists]);

  h=await openReply([own(),boss()]);h.type('Đang gõ dở');
  h.btn(7,'edit').click();h.btn(7,'cancel').click();
  eq('chữ gõ dở còn nguyên sau khi huỷ sửa',[h.compose(),h.el('input').value,h.el('count').textContent,h.el('submit').disabled],[true,'Đang gõ dở','10 / 1000',false]);
  h.btn(7,'edit').click();h.edit(7,'Mới');h.lang('en');h.lang('vi');h.btn(7,'save').click();await h.answer({replies:[own({content:'Mới'}),boss()]});
  eq('chữ gõ dở còn nguyên sau khi lưu',[h.compose(),h.el('input').value,h.el('submit').disabled],[true,'Đang gõ dở',false]);
  h.btn(8,'delete').click();h.btn(8,'cancel').click();h.btn(8,'delete').click();h.btn(8,'confirm').click();await h.answer({replies:[own({content:'Mới'})]});
  eq('chữ gõ dở còn nguyên sau khi xoá, gửi được',[h.ids(),h.el('input').value,h.focus(),h.el('submit').disabled],[[7],'Đang gõ dở','input',false]);
  h.el('submit').click();eq('chữ gõ dở gửi đúng nội dung',h.writes().at(-1),WRITE('POST','Đang gõ dở'));

  const GENERAL='Chưa lưu được phản hồi. Vui lòng thử lại';
  const ERRORS=[[409,'REVIEW_HIDDEN','Đánh giá đang ẩn nên không thể trả lời'],[403,'REVIEW_REPLY_FORBIDDEN','Bạn không có quyền sửa hoặc xóa phản hồi này'],[404,'REVIEW_REPLY_NOT_FOUND','Phản hồi này không còn tồn tại'],
    [404,'REVIEW_NOT_FOUND','Đánh giá này không còn tồn tại'],[400,'REVIEW_INVALID_REPLY',GENERAL],[500,'REVIEW_ADMIN_ERROR',GENERAL],[500,undefined,GENERAL],[500,'toString',GENERAL]];
  const OPS=[
    {name:'gửi',start:h=>h.type('Giữ chữ này'),go:h=>h.el('submit').click(),kept:h=>[h.compose(),h.el('input').value,h.el('submit').disabled,h.el('input').disabled],want:[true,'Giữ chữ này',false,false],error:h=>h.el('error').textContent,focus:'input'},
    {name:'sửa',start:h=>{h.btn(8,'edit').click();h.edit(8,'Giữ chữ này');},go:h=>h.btn(8,'save').click(),kept:h=>[h.compose(),h.btn(8,'input').value,h.btn(8,'save').disabled,h.btn(8,'cancel').disabled],want:[false,'Giữ chữ này',false,false],error:h=>h.part(8,'error'),focus:'8:input'},
    {name:'xoá',start:h=>h.btn(8,'delete').click(),go:h=>h.btn(8,'confirm').click(),kept:h=>[h.compose(),h.part(8,'question'),h.btn(8,'confirm').disabled,h.btn(8,'cancel').disabled],want:[false,'Xóa phản hồi này?',false,false],error:h=>h.part(8,'error'),focus:'8:cancel'}];
  for(const op of OPS){
    h=await openReply([own(),boss()]);op.start(h);
    const messages=()=>h.block().querySelectorAll('.adm-review-reply-error').map(x=>x.textContent).filter(Boolean);
    for(const [status,code,message] of ERRORS){
      op.go(h);eq(op.name+' lại: xoá câu lỗi cũ',messages(),[]);
      await h.answer({code,message:'PRIVATE_STACK'},status);
      eq('lỗi '+status+' '+code+' khi '+op.name+': đúng câu, đúng một chỗ, giữ trạng thái, thử lại được, đúng focus',[op.error(h),messages().length,op.kept(h),h.focus(),h.ids()],[message,1,op.want,op.focus,[7,8]]);
    }
    check('không lộ message của server khi '+op.name,!h.block().textContent.includes('PRIVATE'));
    for(const bad of [{},null,{replies:null},{replies:{}},{replies:[null]},{replies:[{id:1}]},{replies:[own({id:'7'})]},{reply:own()}]){op.go(h);await h.answer(bad);eq(op.name+': response sai dạng '+JSON.stringify(bad).slice(0,30)+' là lỗi chung, giữ trạng thái',[op.error(h),op.kept(h)],[GENERAL,op.want]);}
    h.lang('en');eq('câu lỗi đổi theo ngôn ngữ khi '+op.name,[op.error(h),messages().length],['Could not save the reply. Please try again',1]);h.lang('vi');
    op.go(h);await h.answer({replies:[own()]});eq('thử lại '+op.name+' thành công',[h.ids(),messages(),h.compose()],[[7],[],true]);
  }
  h=await openReply([own()]);h.type('x');h.el('submit').click();await h.answer({},500);h.btn(7,'edit').click();h.btn(7,'cancel').click();
  eq('chuyển sang thao tác khác thì câu lỗi cũ mất, chữ vẫn còn',[h.el('error').textContent,h.el('input').value],['','x']);

  h=await openReply([]);h.type('Chữ riêng');h.key('Escape');
  check('Escape đóng modal và xoá chữ đang gõ',!h.isOpen()&&h.el('input').value===''&&h.block().hidden);
  await h.open();h.type('Chữ riêng');h.i18n.current='en';const n=h.state.calls.length;h.doc.fire('langchange');
  eq('đổi ngôn ngữ khi đang gõ: chữ còn nguyên, không gọi API',[h.el('input').value,h.state.calls.length],['Chữ riêng',n]);h.i18n.current='vi';
  h.el('submit').click();h.doc.body.classList.remove('adm-authed');h.api.reset();
  check('đăng xuất khi đang gửi: đóng ngay, xoá sạch',!h.isOpen()&&h.block().hidden&&h.el('input').value==='');
  h.doc.body.classList.add('adm-authed');await h.api.load(1);await h.open(1);h.type('Đang gõ ở đánh giá khác');
  await h.answer({replies:[own({content:'KẾT QUẢ TRỄ'})]});
  eq('kết quả trễ bị bỏ qua, đánh giá khác không đổi',[h.ids(),h.el('input').value],[[],'Đang gõ ở đánh giá khác']);
  h.el('submit').click();const late=h.state.pending.shift();h.api.reset();await h.api.load(1);await h.open();h.type('Chữ mới');h.el('submit').click();late({code:'REVIEW_HIDDEN'},409);await wait();
  check('lỗi trễ không mở khoá hay báo lỗi cho lần gửi mới',h.el('submit').disabled&&h.el('error').textContent==='');
  h=await openReply([own()]);h.btn(7,'edit').click();h.edit(7,'Dở');h.doc.body.classList.remove('adm-authed');h.api.reset();h.doc.body.classList.add('adm-authed');await h.api.load(1);await h.open();
  eq('đóng giữa lúc sửa: mở lại không còn trạng thái sửa',[h.acts(7),h.part(7,'content'),h.compose()],[['edit','delete'],REPLY.content,true]);

  for(const bad of [undefined,null,{},[null],[{id:0,content:'x'}],[{id:7}]]){const x=await openReply(bad);check('GET có replies = '+JSON.stringify(bad)+': ẩn cả khối',x.block().hidden&&x.ids().length===0);}
  h=await openReply([],{detailFails:true});
  check('lỗi tải chi tiết: ẩn khối',h.block().hidden);
  const retry=h.get('admin-review-detail-retry');h.get(CLOSE).focus();h.key('Tab',{shiftKey:true});check('vòng Tab gồm nút thử lại',h.doc.activeElement===retry);
  h.state.detailFails=false;h.state.review.replies=[own()];retry.click();check('đang tải: ẩn khối',h.block().hidden);await wait();eq('tải lại được thì hiện khối',[h.block().hidden,h.ids()],[false,[7]]);

  const close=()=>h.get(CLOSE);
  const ring=()=>{const on=[],end=h.focus;close().focus();h.key('Tab',{shiftKey:true});on.push(end());check('Tab từ control cuối về Đóng',h.key('Tab')&&h.doc.activeElement===close());return on[0];};
  h=await openReply([own(),boss()]);
  close().focus();check('Tab ở giữa vòng để trình duyệt tự chuyển',!h.key('Tab'));
  eq('nút gửi bị khoá: cuối vòng là ô nhập mới',ring(),'input');
  h.type('x');eq('nút gửi mở khoá: cuối vòng là nút gửi',ring(),'submit');
  for(const [id,action] of [[7,'edit'],[7,'delete'],[8,'edit'],[8,'delete']]){h.btn(id,action).focus();check('control giữa vòng '+id+':'+action+' nằm trong vòng Tab',!h.key('Tab')&&!h.key('Tab',{shiftKey:true})&&h.focus()===id+':'+action);}
  check('thứ tự control trong DOM khớp thứ tự trên màn hình',JSON.stringify(h.block().querySelectorAll('button, textarea').map(x=>x.id.replace('admin-review-reply-','')||x.closest('li').getAttribute('data-reply-id')+x.getAttribute('data-reply-action')))===JSON.stringify(['7edit','7delete','8edit','8delete','input','submit']));
  h.btn(7,'edit').click();eq('đang sửa: cuối vòng là Hủy của phản hồi đó, nút bị khoá không tính',ring(),'7:cancel');
  h.btn(7,'cancel').click();h.btn(8,'delete').click();eq('đang hỏi xoá: cuối vòng là Hủy',ring(),'8:cancel');
  h=await openReply([own()],{status:'hidden'});eq('đánh giá ẩn: cuối vòng là nút Xóa',ring(),'7:delete');

  const hostile='<img src=x onerror=alert(1)>';
  h=await openReply([own({content:hostile,author:{displayName:hostile,role:'staff',deleted:false}})]);
  eq('nội dung có thẻ HTML chỉ là chữ, tên có thẻ HTML không hiện',[h.part(7,'content'),h.item(7).children[0].children.map(x=>x.textContent),h.btn(7,'edit').getAttribute('aria-label'),h.block().querySelectorAll('img').length],[hostile,['Staff','20/12/2026 - 10:04'],'Sửa phản hồi của Staff',0]);
  h.btn(7,'edit').click();eq('ô sửa giữ nguyên chữ có thẻ HTML',[h.btn(7,'input').value,h.block().querySelectorAll('img').length],[hostile,0]);
  const UI=h.i18n.UI,K=Object.keys(UI.vi).filter(k=>/^adm\.review(Reply|Gone)/.test(k)),SAME=['adm.reviewReplyRoleAdmin','adm.reviewReplyRoleStaff'];
  check('khoá phản hồi đủ VI và EN, chỉ nhãn vai trò giống nhau',K.length===13&&K.every(k=>UI.en[k]&&(UI.en[k]===UI.vi[k])===SAME.includes(k)));
  check('mọi khoá phản hồi đều đang được dùng',K.every(k=>(html+source).includes(k)));
}
(async()=>{
  check('Review view remains in the existing Admin panel',section.includes('admin-reviews-title')&&html.includes('data-nav="reviews"'));
  check('eight existing table columns remain',([...section.matchAll(/<th scope="col"/g)]).length===8);
  check('production static markup contains only empty state',!/data-admin-review-id|★|<img|data-admin-review-action/.test(section));
  check('filter exposes only all/visible/hidden',section.includes('value="all"')&&section.includes('value="visible"')&&section.includes('value="hidden"'));
  check('Review markup uses no inline handlers or scripts',!/<script\b(?![^>]*\bsrc=)|\son\w+=|javascript:/i.test(section+html.slice(html.indexOf('<!-- Review detail/confirmation'))));
  check('table scroll, comment clamp and keyboard button styles remain',/overflow-x:auto/.test(css)&&/-webkit-line-clamp:2/.test(css)&&/\.adm-review-actions \.adm-btn:focus-visible/.test(css));
  const r=setup(),original=JSON.stringify([VISIBLE,HIDDEN]);
  eq('startup performs no Review request',r.calls.length,0);
  await r.api.load(1);eq('loader cannot request before Admin authorization',r.calls.length,0);
  r.login({uid:'admin'});await wait(50);
  const nav=r.navs.find(x=>x.getAttribute('data-nav')==='reviews');nav.click();await wait();
  eq('Review tab loads real list API',lists(r).at(-1),'/api/admin/reviews?page=1&limit=20&status=all');
  eq('Review navigation opens only its own view',r.get('view-reviews').style.display,'block');
  check('Review navigation sets accessible current item',nav.getAttribute('aria-current')==='page');
  eq('real rows replace the empty state',rows(r).length,2);
  eq('names are text, not markup',rows(r)[0].children[0].textContent,VISIBLE.user.displayName);
  check('untrusted product name is not innerHTML',rows(r)[0].children[1].innerHTML==='');
  eq('ratings come from API',rows(r).map(row=>allText(row.children[2])),['★★★★☆','★★☆☆☆']);
  check('comment is truncated without mutating original',allText(rows(r)[0].children[3]).length===121&&allText(rows(r)[0].children[3]).endsWith('…'));
  eq('purchase badges use explicit backend booleans',rows(r).map(row=>row.children[4].textContent),['Có','Không']);
  eq('date is DD/MM/YYYY - HH:mm in Vietnam',rows(r)[0].children[5].textContent,'14/10/2026 - 20:32');
  eq('visible/hidden actions reflect real status',rows(r).map(row=>buttons(row).map(x=>x.textContent)),[['Xem chi tiết','Ẩn'],['Xem chi tiết','Hiện lại']]);
  check('there is no Admin delete button',rows(r).every(row=>buttons(row).every(b=>b.getAttribute('data-admin-review-action')!=='delete')));
  r.doc.body.style.overflow='auto';buttons(rows(r)[0])[0].click();await wait();
  check('detail calls dedicated API',r.calls.includes('/api/admin/reviews/51'));
  eq('detail renders full API comment, not cached row preview',field(r,'adm.reviewComment').textContent,'Full API detail <script>');
  eq('detail preserves purchased snapshots',field(r,'pd.reviewPurchasedVariant').textContent,'M lúc mua / Đen lúc mua');
  eq('detail displays update timestamp',field(r,'adm.reviewUpdatedAt').textContent,'15/10/2026 - 08:00');
  check('no private fields are dumped',!allText(r.get('admin-review-detail-fields')).includes('NEVER-RENDER'));
  eq('gallery uses actual review image',r.get('admin-review-gallery').children[0].src,VISIBLE.images[0].url);
  r.get('admin-review-gallery').children[0].fire('error');check('broken review image hides without a fabricated fallback',r.get('admin-review-gallery').children[0].hidden);
  r.get('admin-review-product-image').fire('error');check('broken product image clears its source',r.get('admin-review-product-image').hidden&&r.get('admin-review-product-image').getAttribute('src')===null);
  check('detail locks scroll and focuses Close',r.doc.body.style.overflow==='hidden'&&r.doc.activeElement===r.get('admin-review-detail-close'));
  check('detail traps Tab',key(r.get('admin-review-detail-modal'),'Tab'));
  r.get('admin-review-detail-close').fire('click');check('closing clears private detail and restores scroll',!r.get('admin-review-detail-fields').children.length&&r.doc.body.style.overflow==='auto');
  check('closing restores focus to detail opener',r.doc.activeElement===buttons(rows(r)[0])[0]);
  buttons(rows(r)[1])[0].click();await wait();check('review without images hides gallery and product image',r.get('admin-review-detail-images').hidden&&r.get('admin-review-product-image').hidden);
  check('email is absent when the API does not return it',!field(r,'adm.thEmail'));
  key(r.get('admin-review-detail-modal'),'Escape');check('detail Escape closes the modal',!r.get('admin-review-detail-modal').classList.contains('open'));
  buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-cancel').fire('click');eq('Cancel does not call moderation API',mutations(r).length,0);
  buttons(rows(r)[0])[1].click();key(r.get('admin-review-confirm-modal'),'Escape');eq('Escape does not mutate',mutations(r).length,0);
  buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-modal').fire('click',{target:r.get('admin-review-confirm-modal')});eq('backdrop cancel does not mutate',mutations(r).length,0);
  r.state.deferMutation=true;buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-ok').fire('click');r.get('admin-review-confirm-ok').fire('click');
  eq('double confirm makes exactly one API request',mutations(r).length,1);
  eq('hide payload contains visibility only',JSON.parse(mutations(r)[0].opts.body),{isHidden:true});
  check('pending mutation disables corresponding actions',r.get('admin-review-confirm-ok').disabled&&buttons(rows(r)[0]).every(b=>b.disabled));
  eq('pending mutation does not fake visible status',allText(rows(r)[0].children[6]),'Hiển thị');
  check('keyboard trap handles disabled confirmation controls',key(r.get('admin-review-confirm-modal'),'Tab'));
  const before=lists(r).length;r.state.deferMutation=false;r.state.pending.shift().release();await wait();
  eq('success reloads list from API',lists(r).length,before+1);
  check('success closes confirmation and restores scroll',!r.get('admin-review-confirm-modal').classList.contains('open')&&r.doc.body.style.overflow==='auto');
  eq('reloaded status is persisted server state',allText(rows(r)[0].children[6]),'Đã ẩn');
  buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-ok').fire('click');await wait();
  eq('unhide sends false',JSON.parse(mutations(r).at(-1).opts.body),{isHidden:false});
  eq('unhide is reloaded from backend',allText(rows(r)[0].children[6]),'Hiển thị');
  r.state.failMutation=true;buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-ok').fire('click');await wait();
  eq('failed API does not fake status',allText(rows(r)[0].children[6]),'Hiển thị');
  check('failed mutation is retryable with safe error',!r.get('admin-review-confirm-ok').disabled&&r.get('admin-review-confirm-feedback').textContent===r.i18n.t('adm.reviewModerationError'));
  r.state.failMutation=false;r.get('admin-review-confirm-ok').fire('click');await wait();eq('retry persists visibility',allText(rows(r)[0].children[6]),'Đã ẩn');
  r.get('admin-review-status').value='visible';r.get('admin-review-status').fire('change');await wait();eq('filter resets to first page',lists(r).at(-1),'/api/admin/reviews?page=1&limit=20&status=visible');
  eq('empty filtered list uses empty state',allText(rows(r)[0]),'Chưa có đánh giá nào.');
  r.state.rows=Array.from({length:21},(_,i)=>({...VISIBLE,id:100+i,status:i===20?'hidden':'visible'}));r.get('admin-review-status').value='all';r.get('admin-review-status').fire('change');await wait();
  check('pagination has native bounded controls',r.get('admin-review-prev').disabled&&!r.get('admin-review-next').disabled);
  r.get('admin-review-next').fire('click');await wait();eq('next page fetches bounded API list',lists(r).at(-1),'/api/admin/reviews?page=2&limit=20&status=all');eq('last page has one real row',rows(r).length,1);
  // Simulate another admin removing the last filtered row while this page is open.
  r.state.rows=r.state.rows.slice(0,20);await r.api.load(2);eq('backend clamp is reflected in pager',r.get('admin-review-page').textContent,'Trang 1 / 1');
  r.state.rows.push({...VISIBLE,id:121});r.get('admin-review-status').value='visible';r.get('admin-review-status').fire('change');await wait();r.get('admin-review-next').fire('click');await wait();
  eq('last filtered page before mutation contains one row',rows(r).length,1);
  buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-ok').fire('click');await wait();
  eq('hiding last filtered row reloads and clamps back to page one',r.get('admin-review-page').textContent,'Trang 1 / 1');eq('clamped filtered page contains remaining rows',rows(r).length,20);
  const beforeLang=r.calls.length;r.i18n.current='en';r.doc.fire('langchange');eq('language change does not refetch or mutate',r.calls.length,beforeLang);
  eq('loaded labels switch to English',buttons(rows(r)[0]).map(b=>b.textContent),['View details','Hide']);
  r.state.failList=true;await r.api.load(1);check('list failure has retry instead of a false empty state',allText(rows(r)[0]).includes(r.i18n.t('adm.reviewLoadError')));
  r.state.failList=false;rows(r)[0].children[0].children[0].fire('click');await wait();eq('list retry restores actual data',rows(r).length,20);
  r.state.failDetail=true;buttons(rows(r)[0])[0].click();await wait();check('detail failure does not reuse stale row object',allText(r.get('admin-review-detail-fields')).includes(r.i18n.t('adm.reviewLoadError'))&&!field(r,'adm.reviewComment'));
  r.state.failDetail=false;r.get('admin-review-detail-fields').children[0].children[0].children[0].fire('click');await wait();eq('detail retry loads fresh API data',field(r,'adm.reviewComment').textContent,'Full API detail <script>');
  r.get('admin-review-detail-close').fire('click');
  r.state.deferList=true;const old=r.api.load(1);r.get('admin-review-status').value='hidden';r.get('admin-review-status').fire('change');
  check('list loading is announced and controls disabled',r.get('admin-reviews-body').getAttribute('aria-busy')==='true'&&r.get('admin-review-status').disabled);
  const older=r.state.pending.shift(),newer=r.state.pending.shift();newer.release();await wait();older.release();await old;
  check('late previous filter cannot overwrite the newest filter',rows(r).every(row=>allText(row.children[6])==='Hidden'));
  r.state.deferList=false;r.get('admin-review-status').value='all';r.get('admin-review-status').fire('change');await wait();
  r.state.deferDetail=true;buttons(rows(r)[0])[0].click();r.get('admin-review-detail-close').fire('click');r.state.deferDetail=false;r.state.pending.shift().release();await wait();
  check('late detail cannot reopen a closed modal',!r.get('admin-review-detail-modal').classList.contains('open')&&!r.get('admin-review-detail-fields').children.length);
  r.state.deferList=true;const pending=r.api.load(1);r.login(null);r.state.deferList=false;r.state.pending.shift().release();await pending;
  eq('late list after logout cannot expose review data',allText(rows(r)[0]),'No reviews yet.');
  check('logout restores modal and scrolling state',!r.get('admin-review-confirm-modal').classList.contains('open')&&r.doc.body.style.overflow==='auto');
  const callsAfterLogout=r.calls.length;await r.api.load(1);eq('loader remains blocked after logout',r.calls.length,callsAfterLogout);
  r.login({uid:'admin'});await wait(50);nav.click();await wait();
  r.state.deferMutation=true;buttons(rows(r)[0])[1].click();r.get('admin-review-confirm-ok').fire('click');r.login(null);r.state.deferMutation=false;r.state.pending.shift().release();await wait();
  eq('late mutation cannot reload private rows after logout',allText(rows(r)[0]),'No reviews yet.');
  eq('source fixtures were never mutated',JSON.stringify([VISIBLE,HIDDEN]),original);eq('no review state written to browser storage',r.writes.length,0);
  check('no unexpected console errors',!r.log.some(x=>x[0]==='console.error'));
  await replyTests();
})().catch(e=>{console.error(e);process.exitCode=1;});
