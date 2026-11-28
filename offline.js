(()=>{const button=document.querySelector('#saveOffline'),status=document.querySelector('#offlineStatus');let registration;
async function init(){if(!('serviceWorker'in navigator)||!window.isSecureContext){button.disabled=true;status.textContent='Сохранение доступно по HTTPS или на localhost.';return;}
try{registration=await navigator.serviceWorker.register('./sw.js');await navigator.serviceWorker.ready;
const keys=await caches.keys();const key='samruk-web-1-'+new URL('./',location.href).pathname+'complete';
if(keys.includes(key)&&await(await caches.open(key)).match(new URL('__offline_ready__',location.href).href))status.textContent='Файлы сохранены. Проверьте запуск этой ссылки с отключённым интернетом. Браузер может очистить сохранённые данные.';
}catch(e){status.textContent='Сохранение недоступно: '+e.message;}}
button.onclick=async()=>{if(!registration)return;button.disabled=true;status.textContent='Сохраняем файлы… Не закрывайте страницу.';
try{await navigator.serviceWorker.ready;const worker=registration.active;if(!worker)throw Error('Обновите страницу и повторите.');
const channel=new MessageChannel();let timeout;
const reset=()=>{clearTimeout(timeout);timeout=setTimeout(()=>{button.disabled=false;status.textContent='Сохранение заняло слишком долго. Проверьте интернет и повторите.';channel.port1.close();},120000);};reset();
channel.port1.onmessage=async e=>{reset();const m=e.data;if(m.error){clearTimeout(timeout);button.disabled=false;status.textContent='Не удалось сохранить все файлы: '+m.error;channel.port1.close();return;}
status.textContent='Сохранено файлов: '+m.done+' / '+m.total;
if(m.ready){clearTimeout(timeout);channel.port1.close();button.disabled=false;let persisted=false;try{persisted=!!await navigator.storage?.persist?.();}catch{}status.textContent='Все файлы сохранены. Отключите интернет и проверьте эту же ссылку и камеру. '+(persisted?'':'Браузер может удалить сохранённые данные; перед защитой проверьте доступность.');}};
worker.postMessage({type:'SAVE_OFFLINE'},[channel.port2]);
}catch(e){button.disabled=false;status.textContent='Ошибка сохранения: '+e.message;}};init();})();
