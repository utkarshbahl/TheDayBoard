(function(){
  var D=window.CAMPUS_MAP, svg=document.getElementById("cmapSvg"), detail=document.getElementById("cmapDetail");
  if(!D||!svg)return;
  var NS="http://www.w3.org/2000/svg", vb=D.viewBox.slice(), cat="all", q="";
  function el(n,a){var e=document.createElementNS(NS,n);for(var k in a)e.setAttribute(k,a[k]);return e;}
  (D.greens||[]).forEach(function(g){svg.appendChild(el("ellipse",{cx:g.x,cy:g.y,rx:g.rx,ry:g.ry,class:"cmap-green"}));if(g.label){var lt=el("text",{x:g.x,y:g.y,class:"cmap-green-label","text-anchor":"middle"});lt.textContent=g.label;svg.appendChild(lt);}});
  for(var i=0;i<70;i++){var tx=40+((i*137)%920),ty=40+((i*89)%620);svg.appendChild(el("circle",{cx:tx,cy:ty,r:5+(i%4),class:"cmap-tree"}));}
  D.roads.forEach(function(d){svg.appendChild(el("path",{d:d,class:"cmap-road"}));svg.appendChild(el("path",{d:d,class:"cmap-path"}));});
  var groups={};
  D.landmarks.forEach(function(l){
    var g=el("g",{tabindex:"0",role:"button","aria-label":l.name});
    g.appendChild(el("polygon",{points:l.shape||(l.x+","+l.y+" "+(l.x+l.w)+","+l.y+" "+(l.x+l.w)+","+(l.y+l.h)+" "+l.x+","+(l.y+l.h)),class:"cmap-bldg cmap-cat-"+l.cat,"data-id":l.id}));
    if(l.pitch){g.appendChild(el("rect",{x:l.x+l.w/2-14,y:l.y+18,width:28,height:l.h-36,rx:8,class:"cmap-pitch"}));g.appendChild(el("ellipse",{cx:l.x+l.w/2,cy:l.y+l.h/2,rx:l.w/3,ry:l.h/3,class:"cmap-pitch-ring"}));}
    var i=el("text",{x:l.x+16,y:l.y+34,class:"cmap-icon"});i.textContent=l.icon;g.appendChild(i);
    var t=el("text",{x:l.x+16,y:l.y+l.h-16,class:"cmap-label"});t.textContent=l.name;g.appendChild(t);
    function pick(){select(l);}
    g.addEventListener("click",pick);
    g.addEventListener("keydown",function(e){if(e.key==="Enter"||e.key===" "){e.preventDefault();pick();}});
    svg.appendChild(g);groups[l.id]=g;
  });
  function select(l){
    svg.querySelectorAll(".cmap-bldg").forEach(function(r){r.classList.toggle("is-selected",r.dataset.id===l.id);});
    detail.innerHTML="<h2></h2><p></p><p class='cmap-note'>Schematic map, not to scale. <a target='_blank' rel='noopener'>Open in Google Maps for directions ↗</a></p>";
    detail.querySelector("h2").textContent=l.icon+" "+l.name;
    detail.querySelector("p").textContent=l.desc;
    detail.querySelector("a").href="https://www.google.com/maps/search/?api=1&query="+encodeURIComponent(l.name+" LNMIIT Jaipur");
  }
  function apply(){
    svg.setAttribute("viewBox",vb.join(" "));
    D.landmarks.forEach(function(l){
      var show=(cat==="all"||l.cat===cat)&&(!q||l.name.toLowerCase().includes(q));
      groups[l.id].classList.toggle("cmap-dim",!show);
    });
  }
  var chips=document.getElementById("cmapChips");
  D.categories.forEach(function(c){
    var b=document.createElement("button");b.className="cmap-chip"+(c.id==="all"?" is-active":"");b.textContent=c.label;
    b.onclick=function(){cat=c.id;chips.querySelectorAll(".cmap-chip").forEach(function(x){x.classList.toggle("is-active",x===b);});apply();};
    chips.appendChild(b);
  });
  document.getElementById("cmapSearch").addEventListener("input",function(e){q=e.target.value.trim().toLowerCase();apply();});
  function zoom(f){var cx=vb[0]+vb[2]/2,cy=vb[1]+vb[3]/2;vb[2]=Math.min(1200,Math.max(250,vb[2]*f));vb[3]=vb[2]*0.7;vb[0]=cx-vb[2]/2;vb[1]=cy-vb[3]/2;apply();}
  document.getElementById("cmapIn").onclick=function(){zoom(.75);};
  document.getElementById("cmapOut").onclick=function(){zoom(1.33);};
  document.getElementById("cmapReset").onclick=function(){vb=D.viewBox.slice();apply();};
  svg.addEventListener("wheel",function(e){e.preventDefault();zoom(e.deltaY<0?.9:1.1);},{passive:false});
  var drag=null,pointers=new Map(),pinch=0;
  svg.addEventListener("pointerdown",function(e){pointers.set(e.pointerId,[e.clientX,e.clientY]);drag=[e.clientX,e.clientY];svg.setPointerCapture(e.pointerId);});
  svg.addEventListener("pointermove",function(e){
    if(!pointers.has(e.pointerId))return;pointers.set(e.pointerId,[e.clientX,e.clientY]);
    if(pointers.size===2){var p=[...pointers.values()],d=Math.hypot(p[0][0]-p[1][0],p[0][1]-p[1][1]);if(pinch)zoom(pinch/d);pinch=d;return;}
    if(!drag)return;var r=svg.getBoundingClientRect(),s=vb[2]/r.width;
    vb[0]-=(e.clientX-drag[0])*s;vb[1]-=(e.clientY-drag[1])*s;drag=[e.clientX,e.clientY];apply();
  });
  ["pointerup","pointercancel"].forEach(function(ev){svg.addEventListener(ev,function(e){pointers.delete(e.pointerId);drag=null;pinch=0;});});
  select(D.landmarks[2]);apply();
})();
