import { weightedScore } from './affinity';
import type { PhoneState } from './phone';

export const relationshipTopics = ['friendship', 'dating', 'separation'] as const;
type Topic = typeof relationshipTopics[number];
export const sharedMemories = ['walk', 'cinema', 'drive', 'home'] as const;
type SharedMemory = typeof sharedMemories[number];
export const relationshipRevisits = ['postponed', 'declined', 'separated'] as const;
type Revisit = typeof relationshipRevisits[number];
export const datingThreshold = 80;
export const breakupThreshold = 50;
export const relationshipGraceDays = 3;
const friendshipTopicThreshold = 74;
export const relationshipHistoryLimit = 20;
export const relationshipChoices = ['mutual', 'friendship', 'commit', 'relationshipLater', 'stayFriends'] as const;
type Choice = typeof relationshipChoices[number];
export interface RelationshipDiscussion {
  readonly topic: Topic;
  readonly day: number;
  readonly id: number;
  readonly memory?: SharedMemory;
  readonly revisit?: Revisit;
}
export interface RelationshipExchange {
  readonly day: number;
  readonly revision: number;
  readonly choice: Choice;
  readonly discussion?: RelationshipDiscussion;
}

const dialogues = {
  friendship: {
    label: 'Поговорить о дружбе',
    prompt: 'Мне нравится, что мы стали чаще видеться. А как ты себя чувствуешь рядом со мной?',
    choices: [
      { choice: 'mutual', answer: 'Мне хочется узнать тебя ближе.', reaction: 'Мне тоже интересно, как всё будет дальше. А пока мне и так хорошо с тобой.' },
      { choice: 'stayFriends', answer: 'Я дорожу нашей дружбой.', reaction: 'Я тоже. Здорово, когда рядом есть человек, которому можно написать просто так.' },
      { choice: 'relationshipLater', answer: 'Мне пока трудно это сформулировать.', reaction: 'Ничего страшного. Мне приятно, что мы можем говорить об этом спокойно.' },
    ],
  },
  dating: {
    label: 'Поговорить о чувствах',
    prompt: 'Ты хотел мне что-то сказать? Я слушаю.',
    choices: [
      { choice: 'commit', answer: 'Мне очень хорошо с тобой. Я долго думал и решил, что не хочу быть тебе просто другом. Давай встречаться?', reaction: 'Да, я тоже этого хочу. Давай выберем день для нашего первого свидания.' },
      { choice: 'stayFriends', answer: 'Мне важно сохранить дружбу.', reaction: 'Спасибо, что сказал прямо. Давай пока оставим эту тему. Я по-прежнему рада тебя видеть.' },
      { choice: 'relationshipLater', answer: 'Мне нужно время подумать.', reaction: 'Конечно. Я не тороплю тебя. Поговорим, когда будешь готов.' },
    ],
  },
  separation: {
    label: 'Предложить остаться друзьями',
    prompt: 'Ты хотел поговорить о нас. Я тебя слушаю.',
    choices: [
      { choice: 'friendship', answer: 'Я хочу, чтобы мы остались друзьями.', reaction: 'Мне грустно это слышать, но я уважаю твой выбор. Дай мне немного времени.' },
      { choice: 'relationshipLater', answer: 'Давай вернёмся к этому позже.', reaction: 'Хорошо. Спасибо, что предупредил.' },
    ],
  },
} as const;

const memoryLines: Record<SharedMemory, string> = {
  walk: 'После той прогулки я ещё долго улыбалась.',
  cinema: 'Помнишь, как мы после кино никак не могли договориться, кто из героев прав?',
  drive: 'Я до сих пор вспоминаю нашу поездку к реке.',
  home: 'Мне понравилось, как мы провели время у тебя дома.',
};

const legacyReactions: Record<Choice, readonly [string, string]> = {
  relationshipLater: ['Мне нужно время.', 'Конечно. Не хочу тебя торопить.'],
  stayFriends: ['Я дорожу нашей дружбой.', 'Спасибо, что сказал прямо. Я тоже ценю нашу дружбу.'],
  mutual: ['Мне тоже хочется стать ближе.', 'Я рада, что это взаимно.'],
  commit: ['Я хочу быть с тобой.', 'Мне хорошо рядом с тобой. Давай попробуем!'],
  friendship: ['Мне важно сохранить дружбу.', 'Спасибо за честность. Останемся друзьями.'],
};

export function validRelationshipAnswer(topic: Topic, choice: unknown) {
  return dialogues[topic].choices.some(option => option.choice === choice);
}

export function promptFor({ topic, memory, revisit }: RelationshipDiscussion) {
  const prompt = revisit === 'postponed' ? 'Мы отложили разговор о нас. Если ты хочешь к нему вернуться, я слушаю.'
    : revisit === 'declined' ? 'Мы договорились остаться друзьями. Ты хотел мне что-то сказать?'
    : revisit === 'separated' ? 'После нашего расставания мы снова стали чаще общаться. Что ты хотел мне сказать?'
    : dialogues[topic].prompt;
  return [memory && !revisit ? memoryLines[memory] : '', prompt].filter(Boolean).join(' ');
}

export function relationshipHistory(entry: RelationshipExchange) {
  const { discussion, choice, day, revision } = entry;
  const prompt = discussion ? promptFor(discussion) : 'Как ты видишь наши отношения?';
  const modern = discussion && dialogues[discussion.topic].choices.find(option => option.choice === choice);
  const [answer, incoming] = modern ? [modern.answer, modern.reaction] : legacyReactions[choice];
  return [
    { day: discussion?.day ?? day, revision: discussion?.id ?? revision, prompt },
    { day, revision, answer, incoming },
  ];
}

export function inRelationship(phone: PhoneState) {
  return phone.consent === 'dating' || phone.consent === 'close';
}

export function completeDiscussion(history: readonly RelationshipExchange[], entry: RelationshipExchange) {
  const exchanges = [...history, entry];
  if (exchanges.length <= relationshipHistoryLimit) return exchanges;
  const first = exchanges[0]!;
  return first.discussion?.topic === 'friendship' ? [first, ...exchanges.slice(2)] : exchanges.slice(1);
}

export function relationshipView(phone: PhoneState, day: number, known: boolean, livingTogether: boolean) {
  const history = phone.relationshipLog ?? [];
  const latest = history.filter(entry => entry.discussion).at(-1);
  const lastDating = history.filter(entry => entry.discussion?.topic === 'dating' || entry.discussion?.topic === 'separation').at(-1);
  const revisit: Revisit | undefined = (phone.breakupDay ?? 0) > (lastDating?.day ?? 0) ? 'separated'
    : lastDating?.choice === 'stayFriends' || lastDating?.choice === 'friendship' ? 'declined'
    : lastDating?.choice === 'relationshipLater' && lastDating.discussion?.topic === 'dating' ? 'postponed' : undefined;
  const cooldown = latest?.choice === 'stayFriends' && latest.discussion?.topic === 'dating' || latest?.choice === 'friendship' ? 3 : 1;
  const daysUntil = latest ? Math.max(0, cooldown - (day - latest.day)) : 0;
  const refusal = history.filter(entry => entry.discussion?.topic === 'dating' && entry.choice === 'stayFriends' ||
    entry.discussion?.topic === 'separation' && entry.choice === 'friendship').at(-1);
  const renewalDay = Math.max(phone.breakupDay ?? 0, refusal?.day ?? 0);
  const needsSharedEvent = renewalDay > 0 && (phone.meetDay ?? 0) <= renewalDay;
  const score = Math.floor(weightedScore(phone.scores) / 100);
  const canAccept = phone.milestone && score >= datingThreshold && !phone.conflict && !needsSharedEvent;
  const discussion = livingTogether ? undefined : phone.relationshipDiscussion;
  const active = discussion && {
    ...discussion, prompt: promptFor(discussion),
    answers: dialogues[discussion.topic].choices.map(option => ({ ...option, available: option.choice !== 'commit' || canAccept })),
  };
  let topic: Topic | undefined;
  if (!livingTogether && known && !active && !daysUntil && !phone.conflict && !phone.session && phone.houseVisit !== 'talk') {
    if (inRelationship(phone)) topic = 'separation';
    else if (canAccept) topic = 'dating';
    else if (score >= friendshipTopicThreshold && score < datingThreshold &&
             !history.some(entry => entry.discussion?.topic === 'friendship')) topic = 'friendship';
  }
  return { active, next: topic && { topic, label: dialogues[topic].label, ...(topic === 'dating' && revisit ? { revisit } : {}) },
    daysUntil, canAccept, needsSharedEvent };
}

export function recentSharedMemory(phone: PhoneState): SharedMemory | undefined {
  const outing = phone.messages.filter(message => message.topic === 'walk' || message.topic === 'cinema' || message.topic === 'drive').at(-1);
  const home = phone.homeHistory?.at(-1);
  if (home && (!outing || home.day > outing.day)) return 'home';
  const topic = outing?.topic;
  return topic === 'walk' || topic === 'cinema' || topic === 'drive' ? topic : undefined;
}
