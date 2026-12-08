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
      fpsLimit: 60,
      detectRetina: true,
      background: { color: { value: 'transparent' } },
      particles: {
        number: {
          value: density,
          density: { enable: true, width: 1000, height: 700 },
        },
        color: { value: ['#ffffff', '#93c5fd', '#67e8f9'] },
        links: {
          enable: true,
          color: '#bfdbfe',
          distance: 165,
          opacity: 0.3,
          width: 1,
        },
        move: {
          enable: true,
          speed: 1.15,
          direction: 'none',
          random: true,
          straight: false,
          outModes: { default: 'out' },
        },
        opacity: {
          value: { min: 0.2, max: 0.8 },
          animation: {
            enable: true,
            speed: 0.8,
            minimumValue: 0.15,
            sync: false,
          },
        },
        shape: { type: 'circle' },
        size: {
          value: { min: 1.2, max: 3 },
          animation: {
            enable: true,
            speed: 2,
            minimumValue: 0.8,
            sync: false,
          },
        },
      },
      interactivity: {
        events: {
          onHover: { enable: true, mode: 'grab' },
          resize: { enable: true },
        },
        modes: {
          grab: {
            distance: 165,
            links: { opacity: 0.5 },
          },
        },
      },
    }),
    [density],
  );

  if (!ready) return null;

  return (
    <div className="crm-particle-layer" aria-hidden="true">
      <Particles
        id={id}
        className="crm-particle-canvas"
        options={options}
      />
    </div>
  );
};
