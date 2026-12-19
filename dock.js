// dock.js — makes the floating preview/Show dock collapsible and draggable on phones.
(function(){
  var dock=document.getElementById("dock"), handle=document.getElementById("dock-handle"),
      grip=document.getElementById("dock-grip"), tog=document.getElementById("dock-toggle");
  if(!dock||!handle||!tog) return;
  var KEY="bethel-dock", mq=window.matchMedia("(max-width:899px)");
  function load(){ try{ return JSON.parse(localStorage.getItem(KEY))||{}; }catch(e){ return {}; } }
  function save(){ try{ localStorage.setItem(KEY, JSON.stringify(st)); }catch(e){} }
  var st=load();                       // {collapsed:bool, x:number, y:number}

  function clamp(){
    if(!dock.classList.contains("moved")) return;
    var r=dock.getBoundingClientRect(), w=window.innerWidth, h=window.innerHeight;
    var x=Math.min(Math.max(8,r.left), Math.max(8,w-r.width-8));
    var y=Math.min(Math.max(8,r.top),  Math.max(8,h-r.height-8));
    dock.style.left=x+"px"; dock.style.top=y+"px";
    st.x=x; st.y=y;
  }
  function applyCollapsed(){
    var c=!!st.collapsed;
    dock.classList.toggle("collapsed", c && mq.matches);
    document.body.classList.toggle("dock-collapsed", c && mq.matches);
    tog.textContent=c?"▴":"▾";
    tog.setAttribute("aria-expanded", String(!c));
    tog.setAttribute("aria-label", c?"Expand preview":"Collapse preview");
    clamp();
  }
  function place(){
    if(!mq.matches){ dock.classList.remove("moved","collapsed"); dock.style.left=dock.style.top=""; document.body.classList.remove("dock-collapsed"); return; }
    if(typeof st.x==="number" && typeof st.y==="number"){
      dock.classList.add("moved"); dock.style.left=st.x+"px"; dock.style.top=st.y+"px";
    }
    applyCollapsed(); clamp();
  }
  function reset(){ delete st.x; delete st.y; dock.classList.remove("moved"); dock.style.left=dock.style.top=""; save(); }

  tog.addEventListener("click", function(){ st.collapsed=!st.collapsed; applyCollapsed(); save(); });

  // drag by the handle (anywhere on it except the collapse button)
  var drag=null, lastTap=0;
  handle.addEventListener("pointerdown", function(e){
    if(!mq.matches || e.target.closest(".dock-toggle")) return;
    var now=Date.now(); if(now-lastTap<350){ reset(); lastTap=0; return; } lastTap=now;
    var r=dock.getBoundingClientRect();
    dock.classList.add("moved","dragging");
    dock.style.left=r.left+"px"; dock.style.top=r.top+"px";
    drag={dx:e.clientX-r.left, dy:e.clientY-r.top, id:e.pointerId};
    try{ handle.setPointerCapture(e.pointerId); }catch(_){}
    e.preventDefault();
  });
  handle.addEventListener("pointermove", function(e){
    if(!drag||e.pointerId!==drag.id) return;
    var r=dock.getBoundingClientRect();
    var x=Math.min(Math.max(8,e.clientX-drag.dx), window.innerWidth-r.width-8);
    var y=Math.min(Math.max(8,e.clientY-drag.dy), window.innerHeight-r.height-8);
    dock.style.left=x+"px"; dock.style.top=y+"px"; st.x=x; st.y=y;
  });
  function end(e){ if(!drag) return; drag=null; dock.classList.remove("dragging"); save(); }
  handle.addEventListener("pointerup", end); handle.addEventListener("pointercancel", end);

  window.addEventListener("resize", place);
  window.addEventListener("orientationchange", function(){ setTimeout(place,250); });
  if(mq.addEventListener) mq.addEventListener("change", place);
  place();
})();
