import { useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import { pendingAsked } from '../lib/asked';
import { splashSkippedAtBoot, SplashStep } from '../lib/splash';
import { stepText } from '../lib/splashSteps';
import { AskedWords } from './AskedWords';
import closing from './landing/Closing.module.css';
import { Entrance, WayIn } from './Entrance';

/**
 * `/sign-in`, where every way in on the landing page leads: with what was asked there, which waits for the
 * app (lib/asked.ts), or with nothing yet. Whoever is signed in already never sees it, and goes straight on.
 */
export function SignInPage() {
  const { isLoaded, isSignedIn } = useAuth();
  const [words] = useState(pendingAsked);
  if (isLoaded && isSignedIn) return <Navigate to="/" replace />;
  // As at `/` (main.tsx, Home): the splash is still up only where the cookie says they are signed in.
  if (!isLoaded && !splashSkippedAtBoot) return <SplashStep step="signin" text={stepText('signin')} />;
  return (
    <Entrance says={words ? 'On it.' : 'Hey.'} asks={words ? 'First, who’s asking?' : 'Who’s asking?'}>
      {(phone) => (
        <>
          {words && <AskedWords className={closing.hey} words={words} phone={phone} />}
          <WayIn routing="path" path="/sign-in" forceRedirectUrl="/" signUpForceRedirectUrl="/" />
        </>
      )}
    </Entrance>
  );
}
