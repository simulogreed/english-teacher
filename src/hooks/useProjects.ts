import { useState, useEffect, useCallback, useRef } from "react";
import type { Project } from "@/types/chat";
import {
  fetchProjects,
  createProjectDb,
  renameProjectDb,
  updateProjectPromptDb,
  deleteProjectDb,
  LOCAL_USER_ID,
} from "@/lib/db";
import { logger } from "@/lib/logger";

const STORAGE_KEY = "kaginari_projects";

function generateId(): string {
  return crypto.randomUUID();
}

function loadProjectsFromStorage(): Project[] {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (!stored) return [];
    const data = JSON.parse(stored) as Project[];
    return data.map((p) => ({
      ...p,
      createdAt: new Date(p.createdAt as unknown as string),
      updatedAt: new Date(p.updatedAt as unknown as string),
    }));
  } catch {
    return [];
  }
}

function saveProjectsToStorage(projects: Project[]): void {
  try {
    const toSave = projects.map((p) => ({
      ...p,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }));
    localStorage.setItem(STORAGE_KEY, JSON.stringify(toSave));
  } catch (err) {
    logger.error("useProjects", "Failed to save projects to localStorage", err);
  }
}

export function useProjects() {
  const userId = LOCAL_USER_ID;
  const [projects, setProjects] = useState<Project[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);
  const syncingRef = useRef(false);
  const initialLoadDoneRef = useRef(false);

  // Initial load from Supabase, fallback to localStorage
  useEffect(() => {
    if (!userId) {
      const loaded = loadProjectsFromStorage();
      setProjects(loaded);
      setIsLoaded(true);
      initialLoadDoneRef.current = true;
      return;
    }

    fetchProjects(userId)
      .then((data) => {
        setProjects(data);
        setIsLoaded(true);
        initialLoadDoneRef.current = true;
      })
      .catch(() => {
        const loaded = loadProjectsFromStorage();
        setProjects(loaded);
        setIsLoaded(true);
        initialLoadDoneRef.current = true;
      });
  }, [userId]);

  // Persist to Supabase and localStorage
  useEffect(() => {
    if (!isLoaded || syncingRef.current) return;
    saveProjectsToStorage(projects);
  }, [projects, isLoaded]);

  const createProject = useCallback(
    (name: string, customPrompt = "") => {
      const newProject: Project = {
        id: generateId(),
        name,
        customPrompt,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      setProjects((prev) => [newProject, ...prev]);
      if (userId) {
        syncingRef.current = true;
        createProjectDb(newProject, userId)
          .catch((err: unknown) => {
            logger.warn("useProjects", `createProjectDb failed for project ${newProject.id}`, err);
          })
          .finally(() => {
            syncingRef.current = false;
          });
      }
      return newProject.id;
    },
    [userId],
  );

  const renameProject = useCallback(
    (projectId: string, name: string) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, name, updatedAt: new Date() } : p)),
      );
      if (userId) {
        syncingRef.current = true;
        renameProjectDb(projectId, name)
          .catch((err: unknown) => {
            logger.warn("useProjects", `renameProjectDb failed for project ${projectId}`, err);
          })
          .finally(() => {
            syncingRef.current = false;
          });
      }
    },
    [userId],
  );

  const updateProjectPrompt = useCallback(
    (projectId: string, customPrompt: string) => {
      setProjects((prev) =>
        prev.map((p) => (p.id === projectId ? { ...p, customPrompt, updatedAt: new Date() } : p)),
      );
      if (userId) {
        syncingRef.current = true;
        updateProjectPromptDb(projectId, customPrompt)
          .catch((err: unknown) => {
            logger.warn(
              "useProjects",
              `updateProjectPromptDb failed for project ${projectId}`,
              err,
            );
          })
          .finally(() => {
            syncingRef.current = false;
          });
      }
    },
    [userId],
  );

  const deleteProject = useCallback(
    (projectId: string) => {
      setProjects((prev) => prev.filter((p) => p.id !== projectId));
      if (userId) {
        syncingRef.current = true;
        deleteProjectDb(projectId)
          .catch((err: unknown) => {
            logger.warn("useProjects", `deleteProjectDb failed for project ${projectId}`, err);
          })
          .finally(() => {
            syncingRef.current = false;
          });
      }
    },
    [userId],
  );

  const getProject = useCallback(
    (projectId: string) => projects.find((p) => p.id === projectId) ?? null,
    [projects],
  );

  return {
    projects,
    isLoaded,
    createProject,
    renameProject,
    updateProjectPrompt,
    deleteProject,
    getProject,
  };
}
