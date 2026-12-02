'use strict';
window.marketCities = ['Қызылорда','Алматы','Астана','Шымкент','Ақтөбе','Ақтау','Атырау','Қарағанды','Қостанай','Көкшетау','Павлодар','Петропавл','Семей','Талдықорған','Тараз','Түркістан','Орал','Өскемен','Жезқазған','Қонаев'];
window.marketCity = () => {
  const stored = localStorage.getItem('qmarket-city');
  return window.marketCities.includes(stored) ? stored : window.marketCities[0];
};
const citySelect = document.querySelector('#city');
function showCity() {
  document.querySelectorAll('[data-current-city]').forEach(el => { el.textContent = window.marketCity(); });
}
if (citySelect) {
  window.marketCities.forEach(city => citySelect.add(new Option(city, city)));
  citySelect.value = window.marketCity();
  citySelect.addEventListener('change', () => {
    localStorage.setItem('qmarket-city', citySelect.value);
    showCity();
  });
}
showCity();