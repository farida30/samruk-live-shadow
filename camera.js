/* Windows offline controller. Camera access and pose inference are separate stages. */
(function () {
  'use strict';
  const button=document.querySelector('#camera');
  const retry=document.querySelector('#retryCamera');
  const select=document.querySelector('#cameraSelect');
  const preview=document.querySelector('#previewBox');
  const debug=document.querySelector('#debugText');
  const log=[];
  let current=null, scriptPromise=null;
  function note(message){log.push(new Date().toISOString()+' '+message);if(log.length>60)log.shift();}
  function describe(e){
    const names={NotAllowedError:'Браузер или система запретили камеру. Разрешите её для этого адреса в настройках браузера и устройства.',NotFoundError:'Камера не найдена. Подключите её и повторите запуск.',NotReadableError:'Камера занята или недоступна. Закройте Zoom, Teams и другие вкладки; проверьте шторку камеры.',OverconstrainedError:'Выбранная камера недоступна. Выберите «Автоматический выбор».',SecurityError:'Доступ к камере запрещён настройками компьютера.'};
    return names[e.name]||e.message||String(e);
  }
  function bounded(p,ms,message){let timer;return Promise.race([p,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(message)),ms)})]).finally(()=>clearTimeout(timer));}
  function alive(s){return current===s&&s.active;}
  function setBusy(value){busy=value;button.disabled=value;retry.disabled=value;}
  function release(s){
    if(!s||s.released)return;
    s.released=true;
    const wait=s.operation||Promise.resolve();
    Promise.resolve(wait).catch(()=>{}).then(()=>{if(s.model)return s.model.close();}).catch(e=>note('Model cleanup: '+describe(e)));
  }
  function stop(){
    const s=current;current=null;camGeneration++;
    if(s){s.active=false;clearTimeout(s.timer);if(s.stream)s.stream.getTracks().forEach(t=>t.stop());release(s);}
    if(stream)stream.getTracks().forEach(t=>t.stop());
    stream=null;pose=null;video.srcObject=null;landmarks=null;lastSeen=0;
    preview.classList.add('hidden');setBusy(false);note('Camera stopped');
  }
  async function cameras(){
    if(!navigator.mediaDevices||!navigator.mediaDevices.enumerateDevices)return;
    try{const all=await navigator.mediaDevices.enumerateDevices();const old=select.value;
      select.replaceChildren(new Option('Автоматический выбор',''));
      all.filter(d=>d.kind==='videoinput').forEach((d,i)=>select.add(new Option(d.label||('Камера '+(i+1)),d.deviceId)));
      if(Array.from(select.options).some(o=>o.value===old))select.value=old;
    }catch(e){note('Camera list: '+describe(e));}
  }
  function loadPose(){
    if(window.Pose)return Promise.resolve();
    if(scriptPromise)return scriptPromise;
    scriptPromise=new Promise((resolve,reject)=>{
      const script=document.createElement('script');script.src='pose/pose.js';
      const timer=setTimeout(()=>{script.remove();scriptPromise=null;reject(Error('Модуль распознавания не загрузился. Проверьте интернет или сохранённую автономную копию.'));},20000);
      script.onload=()=>{clearTimeout(timer);if(window.Pose)resolve();else {scriptPromise=null;reject(Error('Файл pose.js загружен, но модуль Pose не найден.'));}};
      script.onerror=()=>{clearTimeout(timer);script.remove();scriptPromise=null;reject(Error('Не найден pose/pose.js. Проверьте подключение и полноту опубликованных файлов.'));};
      document.head.append(script);
    });return scriptPromise;
  }
  async function resources(){
    const files=['pose_web.binarypb','pose_landmark_lite.tflite','pose_solution_packed_assets.data','pose_solution_wasm_bin.wasm','pose_solution_simd_wasm_bin.wasm'];
    for(const file of files){const r=await bounded(fetch('pose/'+file,{method:'HEAD',cache:'no-store'}),15000,'Не удалось получить файлы программы. Проверьте подключение или сохранённую копию.');if(!r.ok)throw Error('В комплекте отсутствует '+file+' (HTTP '+r.status+'). Проверьте полноту опубликованных файлов.');}
  }
  function onResults(s,result){
    if(!alive(s))return;
    const l=result.poseLandmarks;
    if(l&&[11,12,15,16].every(i=>l[i]&&(l[i].visibility===undefined||l[i].visibility>.35))){
      landmarks=l;lastSeen=performance.now();
      const width=Math.max(.08,Math.hypot(l[11].x-l[12].x,l[11].y-l[12].y));
      const amount=(shoulder,wrist)=>Math.max(0,Math.min(1,.5+(l[shoulder].y-l[wrist].y)/(width*1.8)));
      leftTarget=amount(11,15);rightTarget=amount(12,16);
      if(wingMode==='sync')leftTarget=rightTarget=(leftTarget+rightTarget)/2;
      document.querySelector('#badge').textContent='● ДВИЖЕНИЯ РАСПОЗНАНЫ';
      status.textContent='Камера и распознавание работают. Поднимайте руки: каждая управляет своим крылом.';
    }else{
      landmarks=null;
      document.querySelector('#badge').textContent='● КАМЕРА РАБОТАЕТ · ВСТАНЬТЕ В КАДР';
      status.textContent='Распознавание запущено. Отойдите на 1,5–2 метра: в кадре должны быть голова, плечи и обе кисти.';
    }
  }
  function modelError(s,e){
    if(!alive(s))return;
    landmarks=null;lastSeen=0;note('Model error: '+describe(e));
    document.querySelector('#badge').textContent='● КАМЕРА ВКЛЮЧЕНА · ОШИБКА РАСПОЗНАВАНИЯ';
    status.textContent='Камера включена — изображение видно справа. Распознавание остановилось: '+describe(e)+' Нажмите «Повторить запуск камеры». Если повторится, откройте диагностику и пришлите её текст.';
    release(s);setBusy(false);
  }
  async function frame(s){
    if(!alive(s))return;
    if(video.readyState<2){s.timer=setTimeout(()=>frame(s),100);return;}
    try{
      s.operation=s.model.send({image:video});
      await bounded(s.operation,20000,'Модель не обработала кадр за 20 секунд. Закройте другие вкладки и попробуйте Edge или Chrome.');
      if(alive(s))s.timer=setTimeout(()=>frame(s),80);
    }catch(e){modelError(s,e);}
  }
  async function start(){
    stop();setMode('camera');setBusy(true);
    const s={active:true,stream:null,model:null,operation:null,released:false,timer:null};current=s;
    status.textContent='Шаг 1/3. Разрешите доступ к камере в запросе браузера.';note('Camera start requested');
    try{
      if(location.protocol==='file:'||!window.isSecureContext)throw Error('Камера требует защищённой ссылки https:// или локального сервера localhost. Откройте опубликованный сайт.');
      if(!navigator.mediaDevices||!navigator.mediaDevices.getUserMedia)throw Error('Браузер не предоставляет доступ к камере. Откройте ссылку непосредственно в Chrome, Edge или Safari.');
      const constraints={width:{ideal:640},height:{ideal:480},frameRate:{ideal:20,max:30}};
      if(select.value)constraints.deviceId={exact:select.value};else constraints.facingMode='user';
      const pending=navigator.mediaDevices.getUserMedia({video:constraints,audio:false});
      pending.then(got=>{if(!alive(s))got.getTracks().forEach(t=>t.stop());},()=>{});
      const got=await bounded(pending,30000,'Запрос камеры остался без ответа. Разрешите камеру возле адресной строки и нажмите «Повторить запуск камеры».');
      if(!alive(s)){got.getTracks().forEach(t=>t.stop());return;}
      s.stream=got;stream=got;video.srcObject=got;
      await bounded(video.play(),10000,'Камера подключена, но кадры не появились. Закройте другие программы с камерой.');
      if(!alive(s))return;
      if(!video.videoWidth)await bounded(new Promise(resolve=>video.addEventListener('loadeddata',resolve,{once:true})),10000,'Камера не передала изображение.');
      if(!alive(s))return;
      preview.classList.remove('hidden');note('Camera video ready');
      got.getVideoTracks().forEach(track=>track.addEventListener('ended',()=>{if(alive(s)){stop();setMode('mouse');status.textContent='Камера отключилась. Подключите её и нажмите «Движения через камеру».';}}));
      await cameras();if(!alive(s))return;
      status.textContent='Шаг 2/3. Камера работает. Загружается локальная модель; подождите до минуты.';
      await resources();if(!alive(s))return;
      await loadPose();if(!alive(s))return;
      const model=new window.Pose({locateFile:file=>new URL('pose/'+file,location.href).href});
      s.model=model;pose=model;
      model.setOptions({modelComplexity:0,smoothLandmarks:true,enableSegmentation:false,minDetectionConfidence:.5,minTrackingConfidence:.5});
      model.onResults(result=>onResults(s,result));
      s.operation=model.initialize();
      await bounded(s.operation,60000,'Модель не запустилась за минуту. Проверьте аппаратное ускорение в Edge/Chrome и драйвер видеокарты.');
      if(!alive(s)){release(s);return;}
      note('Pose initialized');status.textContent='Шаг 3/3. Распознавание готово. Встаньте так, чтобы были видны плечи и кисти.';
      setBusy(false);frame(s);
    }catch(e){
      if(!alive(s))return;
      note('Startup error: '+describe(e));
      if(s.stream){modelError(s,e);}
      else{stop();setMode('mouse');status.textContent=describe(e)+' ['+(e.name||'Error')+']';}
    }finally{if(alive(s))setBusy(false);}
  }
  window.SamrukCamera={start,stop};
  button.onclick=start;retry.onclick=start;
  document.querySelector('#stopCam').onclick=()=>{stop();setMode('mouse');status.textContent='Камера выключена. Можно управлять крыльями мышью или ползунками.';};
  select.onchange=()=>{stop();setMode('mouse');status.textContent='Камера выбрана. Нажмите «Движения через камеру».';};
  document.querySelector('#diagnostics').onclick=()=>{
    const lines=['Самрук Web — диагностика','Страница: '+location.href,'Браузер: '+navigator.userAgent,'Безопасный контекст: '+window.isSecureContext,'Доступ к API камеры: '+!!navigator.mediaDevices,'WebAssembly: '+(typeof WebAssembly!=='undefined'),'Модуль Pose загружен: '+!!window.Pose,'Видео: '+video.videoWidth+'×'+video.videoHeight,'Текущий режим: '+mode,'Сообщение: '+status.textContent,'',...log];
    debug.value=lines.join('\n');debug.classList.remove('hidden');debug.focus();debug.select();
  };
  window.addEventListener('pagehide',stop);
})();
