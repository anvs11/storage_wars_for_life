export const houses = {
  1: { name: 'Бабушкин дом', price: 0, detail: 'Деревянный дом с отдельным металлическим гаражом.' },
  2: { name: 'Синий деревянный дом', price: 23000, detail: 'Можно поставить проигрыватель в комнате.' },
  3: { name: 'Дом с мастерской', price: 55000, detail: 'В мастерской ремонт находок на 25% дешевле.' },
  4: { name: 'Коттедж с галереей', price: 380000, detail: 'Кирпичный коттедж с двойным гаражом и мастерской.' },
  5: { name: 'Белокаменная усадьба', price: 2800000, detail: 'Загородная усадьба с гаражом на три секции и мастерской.' },
} as const;

export const houseCapacity = { 1: 8, 2: 12, 3: 16, 4: 24, 5: 32 } as const;

export const houseLevels = [1, 2, 3, 4, 5] as const;
export type HouseLevel = typeof houseLevels[number];

export function houseLevel(house: 4 | 5 | undefined, workshop: boolean | undefined, hasHome: boolean): HouseLevel {
  return house ?? (workshop ? 3 : hasHome ? 2 : 1);
}

export const housePrestige = {1: 0, 2: 5, 3: 10, 4: 20, 5: 35} as const;
export const cityPercent = (level: HouseLevel) => (level - 1) * 5;

export const homeActivities = [
  { level: 1, title: 'Чай на кухне', cost: 0, stat: 'trust', choices: ['Расскажу, как прошли торги.', 'А как прошёл твой день?'], alternative: 'Оказалось, у неё сегодня тоже был непростой разговор. За чаем она рассказала о нём.', memory: 'За чаем мы разговорились о первых торгах.' },
  { level: 1, title: 'Разговор во дворе', cost: 0, stat: 'interest', choices: ['Покажу мой любимый уголок.', 'Послушаем птиц вместе.'], alternative: 'Мы притихли и наконец расслышали соловья.', memory: 'Мы засиделись на крыльце до заката.' },
  { level: 2, title: 'Посмотреть сериал', cost: 0, stat: 'memories', choices: ['Посмотрим твою любимую серию.', 'Давай выберем сериал вместе.'], alternative: 'Мы спорили о жанрах, пока не нашли сериал, который оба давно хотели посмотреть.', memory: 'Выбрали сериал и договорились не смотреть следующую серию поодиночке.' },
  { level: 2, title: 'Приготовить ужин', cost: 150, stat: 'reliability', choices: ['Покажешь свой рецепт?', 'Давай я приготовлю, а ты попробуешь.'], alternative: 'Мой ужин удался. Она попросила записать рецепт.', memory: 'Я нарезал овощи, а соседка научила меня готовить соус.' },
  { level: 3, title: 'Творческий проект', cost: 100, stat: 'interest', choices: ['Соберём рамку для фотографии.', 'Как бы ты её оформила?'], alternative: 'Она предложила оставить дерево без краски. Получилось красиво.', memory: 'Мы вместе собрали рамку для первой фотографии.' },
  { level: 3, title: 'Настольные игры', cost: 0, stat: 'interest', choices: ['Сыграем до трёх побед?', 'Научи меня своей любимой игре.'], alternative: 'Она объяснила правила, а потом призналась, что самое смешное правило придумала сама.', memory: 'В последнем раунде она всё-таки обыграла меня.' },
  { level: 4, title: 'Бильярд', cost: 0, stat: 'interest', choices: ['Попробую забить в угол.', 'Покажешь, как ты целишься?'], alternative: 'Она подвинула кий и показала, как взять поправку на борт.', memory: 'С третьей попытки удалось положить шар в угол. Соседка взяла реванш.' },
  { level: 4, title: 'Барбекю', cost: 350, stat: 'memories', choices: ['Я займусь овощами.', 'Приготовим вместе по твоему рецепту.'], alternative: 'Мы поделили шампуры и сравнили, у кого перец вышел слаще.', memory: 'Мы запекли овощи на углях и долго сидели у огня.' },
  { level: 5, title: 'Домашний кинотеатр', cost: 0, stat: 'memories', choices: ['Выберешь фильм сегодня?', 'Покажу фильм, о котором рассказывал.'], alternative: 'Мы посмотрели тот самый фильм. Теперь у нас есть любимая общая реплика.', memory: 'После титров мы ещё долго обсуждали финал.' },
  { level: 5, title: 'Ужин на террасе', cost: 600, stat: 'trust', choices: ['Расскажу о своих планах.', 'О чём ты сейчас мечтаешь?'], alternative: 'Она призналась, что хочет увидеть море осенью. Я запомнил.', memory: 'За ужином на террасе мы поделились планами на лето.' },
] as const;

export function cityRewardBonus(baseReward: number, level: HouseLevel, carPercent: number) {
  return Math.round(baseReward * Math.min(60, cityPercent(level) + carPercent) / 100);
}
