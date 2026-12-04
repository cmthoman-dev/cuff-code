import React from 'react';
import { Composition } from 'remotion';
import { Demo, DemoReview, FPS, totalFrames } from './Demo';

export const Root: React.FC = () => (
  <>
    <Composition id="Demo" component={Demo} durationInFrames={totalFrames} fps={FPS} width={1920} height={1080} />
    <Composition id="DemoReview" component={DemoReview} durationInFrames={totalFrames} fps={FPS} width={1920} height={1080} />
  </>
);
