import React, { useEffect, useMemo, useState } from 'react';
import Particles, { initParticlesEngine } from '@tsparticles/react';
import type { ISourceOptions } from '@tsparticles/engine';
import { loadSlim } from '@tsparticles/slim';

let engineInitialization: Promise<void> | null = null;

interface ParticleBackgroundProps {
  id: string;
  density?: number;
}

export const ParticleBackground: React.FC<ParticleBackgroundProps> = ({
  id,
  density = 52,
}) => {
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!engineInitialization) {
      engineInitialization = initParticlesEngine(async (engine) => {
        await loadSlim(engine);
      });
    }

    let active = true;
    engineInitialization.then(() => {
      if (active) setReady(true);
    });

    return () => {
      active = false;
    };
  }, []);

  const options: ISourceOptions = useMemo(
    () => ({
      fullScreen: { enable: false },
      fpsLimit: 45,
      detectRetina: true,
      particles: {
        number: {
          value: density,
          density: { enable: true, width: 1000, height: 700 },
        },
        color: { value: ['#ffffff', '#93c5fd', '#67e8f9'] },
        links: {
          enable: true,
          color: '#bfdbfe',
          distance: 150,
          opacity: 0.22,
          width: 1,
        },
        move: {
          enable: true,
          speed: 0.65,
          direction: 'none',
          random: true,
          straight: false,
          outModes: { default: 'out' },
        },
        opacity: { value: { min: 0.18, max: 0.58 } },
        shape: { type: 'circle' },
        size: { value: { min: 1, max: 2.6 } },
      },
      interactivity: {
        events: {
          onHover: { enable: true, mode: 'grab' },
          resize: { enable: true },
        },
        modes: {
          grab: {
            distance: 145,
            links: { opacity: 0.32 },
          },
        },
      },
    }),
    [density],
  );

  if (!ready) return null;

  return (
    <Particles
      id={id}
      className="h-full w-full"
      options={options}
    />
  );
};
