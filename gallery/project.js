// The same gallery renders a flat album when folders is empty or omitted.
const project = {
  id: 'alta-winter-26',
  title: ['Зимняя кампания 2026', 'Winter campaign 2026'],
  author: null, // Optional { name: 'Studio', url: 'https://example.org' }
  folders: [
    {id: 'Ascent', name: ['Подъём', 'Ascent']},
    {id: 'Freeride', name: ['Спуск', 'Freeride']},
    {id: 'Peaks', name: ['Пейзажи', 'Landscapes']}
  ],
  photos: [
    [241,'Ascent',2103,50,'Альпинист на заснеженном гребне','Climber on a snowy ridge'],
    [248,'Ascent',933,57,'Связка альпинистов на леднике','Climbers on a glacier'],
    [305,'Freeride',2100,57,'Лыжник в красной куртке в глубоком снегу','Skier in red in deep snow'],
    [318,'Peaks',875,50,'Горные пики в тумане','Peaks in the mist'],
    [324,'Freeride',933,48,'Спуск на фоне скал','Ski descent below the cliffs'],
    [336,'Ascent',2184,45,'Подъём на скальный гребень','Climbing a rocky ridge'],
    [353,'Freeride',933,57,'Лыжник под тёмными тучами','Skier under dark clouds'],
    [367,'Peaks',2100,46,'Свет на леднике','Light on a glacier'],
    [381,'Ascent',2100,55,'Переход через зимний лес','Crossing a snowy forest'],
    [392,'Peaks',933,52,'Рассвет у Маттерхорна','Dawn at the Matterhorn'],
    [405,'Freeride',1750,50,'Следы лыж на снегу','Ski tracks in snow'],
    [436,'Peaks',933,52,'Заснеженный склон в облаках','Snowy mountainside through clouds']
  ].map(([id, folder, height, focus, ru, en]) => {
    const file = 'ALTA_' + String(id).padStart(4,'0') + '.jpg';
    return {id, folder, width:1400, height, focus, file, src:'media/'+folder+'/'+file, alt:[ru,en]};
  })
};
