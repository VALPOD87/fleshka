(function(){
/* УРОКИ. Новый урок = новая строка: 'слово в ссылке': {id:'код видео YouTube', t:'название', s:с какой секунды} */
var U={
  prezentacia:{id:'geIrO_0RrW8',t:'Презентация курса PRO PRINT'},
  pechat:{id:'WFqI9EHVyzA',t:'3D-печать: от модели до вещи в руках',s:152},
  hardsurface:{id:'Y1Aq5ulDB1w',t:'Ленивый Hard Surface в Blender'},
  blender:{id:'DDqgF3Wkt-0',t:'Моделирование в Blender с нуля'}
};
var REC='#rec5855643201',VID='1795153227993000001',DEF='prezentacia';
var css='.ppu{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;background:#111;color:#fff;border-radius:5px;overflow:hidden;font:400 16px/1.25 KelsonSansRU,Arial,sans-serif}'+
'.ppu-t{padding:12px 16px 10px;display:flex;gap:12px;align-items:baseline}.ppu-t b{font:700 12px FeatureMono,monospace;color:#fb731f;white-space:nowrap}'+
'.ppu-v{position:relative;width:100%;flex:1 1 0;min-height:0;background:#000}.ppu-v iframe,.ppu-v img{position:absolute;inset:0;width:100%;height:100%;border:0;object-fit:contain}'+
'.ppu-v button{position:absolute;inset:0;width:100%;border:0;background:none;cursor:pointer;padding:0}.ppu-v i{position:absolute;left:50%;top:50%;width:72px;height:72px;margin:-36px;border-radius:50%;background:#fb731f;border:10px solid #fff;box-sizing:border-box}'+
'.ppu-v i:after{content:"";position:absolute;left:54%;top:50%;transform:translate(-50%,-50%);border-left:15px solid #fff;border-top:9px solid transparent;border-bottom:9px solid transparent}'+
'.ppu-l{display:flex;gap:8px;padding:10px 12px 12px;overflow-x:auto;scrollbar-width:none}.ppu-l::-webkit-scrollbar{display:none}'+
'.ppu-l button{flex:0 0 auto;max-width:210px;min-height:44px;padding:6px 12px;border:1px solid #555;border-radius:5px;background:none;color:#fff;font:400 14px/1.2 KelsonSansRU,Arial,sans-serif;text-align:left;cursor:pointer}.ppu-l button:hover,.ppu-l button.on{border-color:#fb731f}'+
'.ppu button:focus-visible{outline:3px solid #fff;outline-offset:-3px}';
function start(){
  var rec=document.querySelector(REC),el=rec&&rec.querySelector('[data-elem-id="'+VID+'"]');
  if(!el)return false;
  var st=document.createElement('style');st.textContent=css;document.head.appendChild(st);
  var links=[].slice.call(rec.querySelectorAll('a[href*="youtu"]')),p=null;
  function frame(k,box){var u=U[k];box.innerHTML='<iframe title="'+u.t+'" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin" src="https://www.youtube.com/embed/'+u.id+'?autoplay=1&rel=0&playsinline=1&start='+(u.s||0)+'"></iframe>'}
  function open(k,play){
    var u=U[k];
    if(!p){p=document.createElement('div');p.className='ppu';el.appendChild(p);links.forEach(function(a){var e=a.closest('.t396__elem');if(e)e.style.visibility='hidden'});var v=el.querySelector('video');if(v)try{v.pause()}catch(e){}}
    p.innerHTML='<div class="ppu-t"><b>'+(k==DEF?'О курсе':'Урок')+'</b><span>'+u.t+'</span></div><div class="ppu-v"><img alt="" src="https://i.ytimg.com/vi/'+u.id+'/hq720.jpg"><button type="button" aria-label="Смотреть: '+u.t+'"><i></i></button></div><div class="ppu-l">'+Object.keys(U).map(function(x){return '<button type="button" data-k="'+x+'"'+(x==k?' class="on"':'')+'>'+U[x].t+'</button>'}).join('')+'</div>';
    var box=p.querySelector('.ppu-v');
    box.querySelector('button').onclick=function(){frame(k,box)};
    [].forEach.call(p.querySelectorAll('.ppu-l button'),function(b){b.onclick=function(){open(b.dataset.k,true);try{var q=new URL(location.href);q.searchParams.set('urok',b.dataset.k);history.replaceState(null,'',q)}catch(e){}}});
    if(play)frame(k,box);
  }
  links.forEach(function(a){a.addEventListener('click',function(e){e.preventDefault();e.stopPropagation();open(DEF,true)},true)});
  var k=(new URLSearchParams(location.search).get('urok')||'').toLowerCase();
  if(Object.prototype.hasOwnProperty.call(U,k))open(k,false);
  return true;
}
var n=0;(function w(){if(!start()&&n++<60)setTimeout(w,250)})();
})();
