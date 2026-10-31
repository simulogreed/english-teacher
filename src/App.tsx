import { useCallback } from "react";
import { ChatCard } from "./components/ChatCard";
import { ModelProvider } from "./contexts/ModelContext";
import {
  StudentProfileProvider,
  useStudentProfile,
  createProfileFromOnboarding,
} from "./contexts/StudentProfileContext";
import { OnboardingOverlay } from "./components/onboarding/OnboardingOverlay";
import type { OnboardingResult, OnboardingSetup } from "./types/onboarding";

function AppContent() {
  const { profile, updateProfile } = useStudentProfile();

  const handleOnboardingComplete = useCallback(
    (result: OnboardingResult, setup: OnboardingSetup) => {
      const updates = createProfileFromOnboarding(result, setup);
      updateProfile(updates);
    },
    [updateProfile],
  );

  if (!profile.onboardingCompleted) {
    return <OnboardingOverlay onComplete={handleOnboardingComplete} />;
  }

  return <ChatCard />;
}

function App() {
  return (
    <ModelProvider>
      <StudentProfileProvider>
        <AppContent />
      </StudentProfileProvider>
    </ModelProvider>
  );
}

export default App;
