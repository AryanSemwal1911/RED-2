import React from "react";
import { Composition, staticFile } from "remotion";
import { getAudioDurationInSeconds, getVideoMetadata } from "@remotion/media-utils";
import { RedVideo } from "./RedVideo";
import type { Meta, Phrase, VideoProps, Word } from "./types";

export const FPS = 30;

const defaultProps: VideoProps = {
  phrases: [], words: [], footageFrames: 0,
  meta: { title: "Red", artist: "", audioFile: "audio.mp3", footageFile: null },
};

const calc = async (): Promise<{ durationInFrames: number; props: VideoProps }> => {
  const [phrases, words, meta] = (await Promise.all([
    fetch(staticFile("phrases.json")).then((r) => r.json()),
    fetch(staticFile("word-timestamps.json")).then((r) => r.json()),
    fetch(staticFile("meta.json")).then((r) => r.json()),
  ])) as [Phrase[], Word[], Meta];
  const seconds = await getAudioDurationInSeconds(staticFile(meta.audioFile));
  let footageFrames = 0;
  if (meta.footageFile) {
    const m = await getVideoMetadata(staticFile(meta.footageFile));
    footageFrames = Math.max(1, Math.floor(m.durationInSeconds * FPS) - 1);
  }
  return { durationInFrames: Math.ceil(seconds * FPS), props: { phrases, words, meta, footageFrames } };
};

export const Root: React.FC = () => (
  <>
    <Composition id="Vertical" component={RedVideo} width={1080} height={1920} fps={FPS}
      durationInFrames={FPS * 10} defaultProps={defaultProps} calculateMetadata={calc} />
    <Composition id="Wide" component={RedVideo} width={1920} height={1080} fps={FPS}
      durationInFrames={FPS * 10} defaultProps={defaultProps} calculateMetadata={calc} />
  </>
);
