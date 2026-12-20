'use strict';
// Private records and authenticated requests stay out of the service worker cache.
self.addEventListener('push',e=>e.waitUntil(self.registration.showNotification('ITACM',{
  body:'🔔 ITACM',icon:'/icon-192.png',tag:'itacm-notifications'
})));
self.addEventListener('notificationclick',e=>{
  e.notification.close();
  e.waitUntil(clients.openWindow('/#/notifications'));
});
