export type Phrase = { id: number; text: string; start: number; end: number };
export type Word = { id: number; word: string; start: number; end: number; phraseId: number; source?: string };
export type Meta = {
  title: string;
  artist: string;
  audioFile: string;
  footageFile: string | null;
  offset?: number; // seconds; +later / -earlier lyrics relative to the song
};
export type VideoProps = { phrases: Phrase[]; words: Word[]; meta: Meta; footageFrames: number };
