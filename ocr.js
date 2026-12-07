/* ══════════════════════════════════════════════════════════════
   Effe Printing — lettura OCR dei display delle rotative (Tesseract.js)
   Usato da produzione.html e da test_ocr.html (banco prova).
   Richiede nella pagina: #scan-wrap con dentro #scan-video e #scan-guide.
   ══════════════════════════════════════════════════════════════ */
// ═══ OCR (Tesseract.js) ═══
// Versione dic 2026:
//  1. legge solo il riquadro di mira (#scan-guide), non tutto il fotogramma
//  2. prepara l'immagine: ingrandimento, scala di grigi, contrasto automatico,
//     testo scuro su fondo bianco, bianco/nero con soglia locale (regge i riflessi), margine bianco
//  3. solo lingua inglese; per le cifre una lettura che accetta solo 0-9 . ,
//  4. il "motore" Tesseract si avvia una volta sola e resta in memoria
//  6. (in produzione.html) quando l'operatore preme "Riprova" la scansione viene salvata in ocr_errori
var OCR_GUIDE={P5:{w:0.70,h:0.40},V7:{w:0.88,h:0.58}};
var OCR_LARGH=1000; // larghezza iniziale del ritaglio per l'OCR; poi si corregge in base all'altezza delle cifre
var _ocrWorker=null,_ocrWorkerP=null,_scanPiega='V7';

function _ocrCaricaLib(){
  if(typeof Tesseract!=='undefined')return Promise.resolve();
  return new Promise(function(res,rej){
    var s=document.createElement('script');
    s.src='https://cdn.jsdelivr.net/npm/tesseract.js@5/dist/tesseract.min.js';
    s.onload=res;s.onerror=function(){rej(new Error('libreria OCR non scaricata'));};
    document.head.appendChild(s);
  });
}
// Avvia il motore OCR una sola volta (i dati della lingua restano in cache nel browser)
function ocrPrepara(){
  if(_ocrWorkerP)return _ocrWorkerP;
  _ocrWorkerP=_ocrCaricaLib().then(function(){
    return Tesseract.createWorker('eng',1,{logger:function(){}});
  }).then(function(w){_ocrWorker=w;return w;})
    .catch(function(e){_ocrWorkerP=null;throw e;});
  return _ocrWorkerP;
}
window.addEventListener('load',function(){
  setTimeout(function(){ocrPrepara().catch(function(e){console.warn('OCR non pronto:',e.message);});},3000);
});

// Posiziona il riquadro di mira in base al tipo di display
function _scanPosGuide(){
  var g=document.getElementById('scan-guide');if(!g)return;
  var d=OCR_GUIDE[_scanPiega]||OCR_GUIDE.V7;
  g.style.width=(d.w*100)+'%';g.style.height=(d.h*100)+'%';
  g.style.left=((1-d.w)*50)+'%';g.style.top=((1-d.h)*50)+'%';
}

// Ritaglia dal video la zona che l'operatore vede dentro il riquadro.
// Il video è mostrato con object-fit:cover, quindi va convertito da coordinate
// schermo a coordinate del fotogramma reale.
function _scanRitaglio(video){
  var vw=video.videoWidth||1280,vh=video.videoHeight||720;
  var wr=document.getElementById('scan-wrap').getBoundingClientRect(),gr=document.getElementById('scan-guide').getBoundingClientRect();
  var s=Math.max(wr.width/vw,wr.height/vh);
  var ox=(wr.width-vw*s)/2,oy=(wr.height-vh*s)/2;
  var sx=(gr.left-wr.left-ox)/s,sy=(gr.top-wr.top-oy)/s,sw=gr.width/s,sh=gr.height/s;
  sx=Math.max(0,sx);sy=Math.max(0,sy);sw=Math.min(vw-sx,sw);sh=Math.min(vh-sy,sh);
  if(!(sw>20&&sh>20)){sx=0;sy=0;sw=vw;sh=vh;}
  var c=document.createElement('canvas');c.width=Math.round(sw);c.height=Math.round(sh);
  c.getContext('2d').drawImage(video,sx,sy,sw,sh,0,0,c.width,c.height);
  return c;
}

// Prepara l'immagine per Tesseract
function _ocrElabora(src,largh){
  var scala=Math.min(3,Math.max(0.3,(largh||OCR_LARGH)/src.width));
  var w=Math.round(src.width*scala),h=Math.round(src.height*scala),pad=24;
  var c=document.createElement('canvas');c.width=w+pad*2;c.height=h+pad*2;
  var x=c.getContext('2d');
  x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);
  x.imageSmoothingEnabled=true;x.imageSmoothingQuality='high';
  x.drawImage(src,pad,pad,w,h);
  var img=x.getImageData(pad,pad,w,h),d=img.data,n=w*h,i,v;
  var g=new Uint8ClampedArray(n),hist=new Array(256).fill(0);
  for(i=0;i<n;i++){v=Math.round(0.299*d[i*4]+0.587*d[i*4+1]+0.114*d[i*4+2]);g[i]=v;hist[v]++;}
  // contrasto automatico: 2° e 98° percentile
  var lo=0,hi=255,acc=0;
  for(i=0;i<256;i++){acc+=hist[i];if(acc>=n*0.02){lo=i;break;}}
  acc=0;for(i=255;i>=0;i--){acc+=hist[i];if(acc>=n*0.02){hi=i;break;}}
  if(hi-lo<10){lo=0;hi=255;}
  for(i=0;i<n;i++){v=Math.round((g[i]-lo)*255/(hi-lo));g[i]=v<0?0:v>255?255:v;}
  // leggera sfocatura 3x3 per togliere il rumore del sensore
  var g2=new Uint8ClampedArray(n),xx,yy;
  for(yy=0;yy<h;yy++)for(xx=0;xx<w;xx++){
    var sm=0,k=0;
    for(var dy=-1;dy<=1;dy++){var y2=yy+dy;if(y2<0||y2>=h)continue;for(var dx=-1;dx<=1;dx++){var x2=xx+dx;if(x2<0||x2>=w)continue;sm+=g[y2*w+x2];k++;}}
    g2[yy*w+xx]=sm/k;
  }
  g=g2;
  // soglia locale (metodo di Bradley con immagine integrale): ogni pixel è confrontato
  // con la media della sua zona, così un riflesso su metà display non cancella le cifre.
  // Si prova sia "testo scuro su fondo chiaro" sia il contrario.
  var W=Math.max(15,Math.round(Math.min(w,h)/6))|1,r2=W>>1,T=0.15,MIN=25;
  function soglia(gg){
    var I=new Float64Array((w+1)*(h+1)),out=new Uint8Array(n),ink=0,X,Y;
    for(Y=0;Y<h;Y++){var rs=0;for(X=0;X<w;X++){rs+=gg[Y*w+X];I[(Y+1)*(w+1)+X+1]=I[Y*(w+1)+X+1]+rs;}}
    for(Y=0;Y<h;Y++){
      var ya=Math.max(0,Y-r2),yb=Math.min(h-1,Y+r2);
      for(X=0;X<w;X++){
        var xa=Math.max(0,X-r2),xb=Math.min(w-1,X+r2),cnt=(xb-xa+1)*(yb-ya+1);
        var mloc=(I[(yb+1)*(w+1)+xb+1]-I[ya*(w+1)+xb+1]-I[(yb+1)*(w+1)+xa]+I[ya*(w+1)+xa])/cnt;
        var p=Y*w+X;
        // inchiostro solo se più scuro della zona del 15% e di almeno MIN livelli (le zone piatte restano bianche)
        if(gg[p]<mloc*(1-T)&&mloc-gg[p]>MIN){out[p]=1;ink++;}
      }
    }
    // spessore medio dell'inchiostro = pixel neri / pixel neri di bordo
    var bordo=0;
    for(Y=1;Y<h-1;Y++)for(X=1;X<w-1;X++){var q=Y*w+X;if(out[q]&&(!out[q-1]||!out[q+1]||!out[q-w]||!out[q+w]))bordo++;}
    return{out:out,ink:ink,spess:bordo?ink/bordo:1e9};
  }
  var inv=new Uint8ClampedArray(n);for(i=0;i<n;i++)inv[i]=255-g[i];
  // con la polarità giusta l'inchiostro sono tratti sottili (le cifre); con quella
  // sbagliata diventa macchie piene intorno alle cifre: si tiene il tratto più sottile
  var sa=soglia(g),sb=soglia(inv),ris=sa.spess<=sb.spess?sa.out:sb.out;
  for(i=0;i<n;i++){v=ris[i]?0:255;d[i*4]=d[i*4+1]=d[i*4+2]=v;d[i*4+3]=255;}
  x.putImageData(img,pad,pad);
  return c;
}

// Riduce un canvas a JPEG per l'archivio errori
function _ocrJpeg(c,maxW,q){
  var s=Math.min(1,maxW/c.width),t=document.createElement('canvas');
  t.width=Math.round(c.width*s);t.height=Math.round(c.height*s);
  t.getContext('2d').drawImage(c,0,0,t.width,t.height);
  return t.toDataURL('image/jpeg',q);
}

// Parole riconosciute con posizione (Tesseract.js v5)
function _ocrParole(data){
  if(data.words&&data.words.length)return data.words;
  var out=[];
  (data.blocks||[]).forEach(function(b){(b.paragraphs||[]).forEach(function(p){(p.lines||[]).forEach(function(l){(l.words||[]).forEach(function(w){out.push(w);});});});});
  return out;
}
function _ocrRighe(data){
  if(data.lines&&data.lines.length)return data.lines;
  var out=[];
  (data.blocks||[]).forEach(function(b){(b.paragraphs||[]).forEach(function(p){(p.lines||[]).forEach(function(l){out.push(l);});});});
  return out;
}

async function _ocrLeggi(canvas,soloCifre){
  var w=await ocrPrepara();
  await w.setParameters({
    tessedit_char_whitelist:soloCifre?'0123456789.,':'',
    tessedit_pageseg_mode:'6'
  });
  var r=await w.recognize(canvas);
  return r.data;
}

// Esegue tutto l'OCR su un ritaglio. Tesseract legge meglio cifre alte circa 20-60 pixel,
// ma la distanza da cui si scatta cambia ogni volta. Quindi:
//  - prima lettura con il ritaglio largo OCR_LARGH;
//  - se le cifre risultano troppo piccole o grandi rifà la lettura con l'ingrandimento giusto;
//  - se non trova cifre o manca un valore prova un ingrandimento diverso (max 3 letture);
//  - tiene la lettura più completa.
async function _ocrEsegui(ritaglio,piega){
  var provate=[],largh=OCR_LARGH,migliore=null;
  // punteggio di una lettura: valori trovati, e soprattutto valori trovati accanto all'etichetta
  function punti(r){return (r.copie_buone!=null?2:0)+(r.scarti!=null?1:0)+(r._etich||0)*4;}
  for(var tent=0;tent<3&&largh;tent++){
    provate.push(largh);
    var elab=_ocrElabora(ritaglio,largh);
    var dC=await _ocrLeggi(elab,true),dT=null,ris;
    if(piega==='P5')ris=parseTesseractP5(dC.text);
    else{dT=await _ocrLeggi(elab,false);ris=parseTesseractV7(dT,dC);}
    var alt=_ocrParole(dC).filter(function(p){return /\d{2,}/.test(p.text||'');})
      .map(function(p){return p.bbox.y1-p.bbox.y0;}).sort(function(a,b){return a-b;});
    var med=alt.length?alt[alt.length>>1]:0,inMisura=med>=20&&med<=60;
    var tent_={risultato:ris,elab:elab,dCifre:dC,dTesto:dT,largh:largh};
    tent_.inMisura=inMisura;
    // a parità di valori trovati preferisce la lettura fatta con le cifre della misura giusta
    if(!migliore||punti(ris)>punti(migliore.risultato)||(punti(ris)===punti(migliore.risultato)&&inMisura&&!migliore.inMisura))migliore=tent_;
    var completo=ris.copie_buone!=null&&ris.scarti!=null&&(piega==='P5'||ris._etich===2);
    if(completo&&inMisura)break;
    // prossima larghezza da provare
    var prossima=null;
    if(med&&!inMisura)prossima=Math.max(300,Math.min(3000,Math.round(largh*38/med)));
    else{[1800,600].forEach(function(c){if(prossima===null&&provate.indexOf(c)<0)prossima=c;});}
    if(prossima!==null&&provate.some(function(x){return Math.abs(x-prossima)<x*0.15;}))prossima=null;
    largh=prossima;
  }
  return migliore;
}


// ── Numeri: accetta separatori delle migliaia con punto, virgola o spazio ──
var OCR_RE_NUM=/\d{1,3}(?:[.,\s]\d{3})+(?!\d)|\d+/g;
function _ocrNumeri(riga){
  var m=riga.match(OCR_RE_NUM)||[];
  return m.map(function(s){return parseInt(s.replace(/[^\d]/g,''),10);}).filter(function(n){return !isNaN(n);});
}
// Nel testo con lettere corregge gli scambi tipici dentro i numeri (O→0, l→1, S→5, B→8)
function _ocrCorreggi(riga){
  return riga.replace(/[0-9OoIl|SBZ][0-9OoIl|SBZ.,]{2,}/g,function(t){
    var cifre=(t.match(/\d/g)||[]).length;
    if(cifre<2)return t;
    return t.replace(/[Oo]/g,'0').replace(/[Il|]/g,'1').replace(/S/g,'5').replace(/B/g,'8').replace(/Z/g,'2');
  });
}
function _ocrCentroY(b){return (b.y0+b.y1)/2;}

// ── Parser P5: posizione verticale (copie sopra, scarti sotto) ──
// Riceve il testo della lettura "solo cifre" del riquadro.
function parseTesseractP5(testo){
  var righe=testo.split('\n').map(function(r){return r.trim();}).filter(function(r){return r.length>0;});
  var perRiga=[];
  righe.forEach(function(riga){
    var nums=(riga.match(OCR_RE_NUM)||[]).filter(function(s){return s.replace(/[^\d]/g,'').length>=2;});
    if(!nums.length)return;
    // nella riga tiene il numero con più cifre
    nums.sort(function(a,b){return b.replace(/[^\d]/g,'').length-a.replace(/[^\d]/g,'').length;});
    perRiga.push(parseInt(nums[0].replace(/[^\d]/g,''),10));
  });
  if(perRiga.length===0)return{copie_buone:null,scarti:null};
  if(perRiga.length===1)return{copie_buone:perRiga[0],scarti:null};
  return{copie_buone:perRiga[perRiga.length-2],scarti:perRiga[perRiga.length-1]};
}

// ── Parser V7: cerca le etichette "copie buone" e "scarti", poi il numero della stessa riga ──
// dTesto = lettura con lettere (per le etichette); dCifre = lettura solo cifre.
// Restituisce anche _etich = quanti valori sono stati trovati tramite etichetta (serve a
// scegliere la lettura migliore quando se ne fanno più d'una).
function parseTesseractV7(dTesto,dCifre){
  var RE_COP=/cop.*buo|buo.*cop|buon|good/i,RE_SCA=/scar|waste|bad/i;
  var copie=null,scarti=null,etich=0;
  // 1) numero scritto sulla stessa riga dell'etichetta nel testo con lettere
  _ocrCorreggi(dTesto.text||'').split('\n').forEach(function(l){
    var nums=_ocrNumeri(l).filter(function(n){return n>=10||/scar|waste|bad/i.test(l);});
    if(!nums.length)return;
    if(copie===null&&RE_COP.test(l)){copie=nums[nums.length-1];etich++;}
    else if(scarti===null&&RE_SCA.test(l)){scarti=nums[nums.length-1];etich++;}
  });
  // 2) etichetta senza numero leggibile → numero più vicino in verticale nella lettura
  //    solo cifre, a destra dell'etichetta
  if(copie===null||scarti===null){
    var righe=_ocrRighe(dTesto),parole=_ocrParole(dCifre),usate=[];
    var vicino=function(riga){
      var b=riga.bbox,cy=_ocrCentroY(b),alt=Math.max(10,b.y1-b.y0),best=null,bd=1e9;
      parole.forEach(function(p){
        if(usate.indexOf(p)>=0)return; // lo stesso numero non vale per due etichette
        var t=(p.text||'').replace(/[^\d]/g,'');if(!t.length)return;
        if(p.bbox.x1<b.x0)return;
        var dy=Math.abs(_ocrCentroY(p.bbox)-cy);
        if(dy>alt*0.6)return;
        if(dy<bd){bd=dy;best=p;}
      });
      if(!best)return null;
      usate.push(best);
      var n=_ocrNumeri(best.text);return n.length?n[0]:null;
    };
    righe.forEach(function(r){
      var t=r.text||'',v;
      if(copie===null&&RE_COP.test(t)){v=vicino(r);if(v!==null){copie=v;etich++;}}
      else if(scarti===null&&RE_SCA.test(t)){v=vicino(r);if(v!==null){scarti=v;etich++;}}
    });
  }
  // 3) ripiego posizionale sulla lettura solo cifre (come la versione precedente)
  if(copie===null){
    var tutti=[],tolto=false;
    (dCifre.text||'').split('\n').forEach(function(l){_ocrNumeri(l).forEach(function(n){
      // il numero già usato per gli scarti non può essere anche le copie
      if(scarti!==null&&n===scarti&&!tolto){tolto=true;return;}
      if(n>=100)tutti.push(n);
    });});
    if(tutti.length>=2){tutti.sort(function(a,b){return b-a;});copie=tutti[0];if(scarti===null)scarti=tutti[1];}
    else if(tutti.length===1)copie=tutti[0];
  }
  if(copie!==null&&copie<10)copie=null; // meno di 10 copie buone: quasi certamente una lettura sbagliata
  return{copie_buone:copie,scarti:scarti,_etich:etich};
}

