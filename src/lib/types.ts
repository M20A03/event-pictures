export interface DepartmentInfo {
  name: string;
  grid_size: number;
  faculty_count: number;
  has_target: boolean;
  target_faculty_id?: string | null;
}

export interface FacultyOption {
  id: string;
  name: string;
  department: string;
  designation: string;
}

export interface LeaderboardRow {
  round_id?: string;
  session_id?: string;
  player_name: string;
  department: string;
  grid_size: number;
  score: number;
  tiles_used: number;
}

export interface GameConfig {
  event_title: string;
  duration_seconds: number;
  penalty_4x4: number;
  penalty_5x5: number;
  speed_bonus_points: number;
  speed_bonus_threshold: number;
}

export interface AdminStats {
  total_faculty: number;
  total_departments: number;
  total_sessions: number;
  total_teams: number;
  completed_rounds: number;
  highest_score: number;
}

export interface SessionSummary {
  code: string;
  status: string;
  created_at: string;
  team_count: number;
  completed_rounds: number;
}

export interface SessionRecords {
  session: {
    code: string;
    status: string;
    created_at: string;
  };
  players: {
    player_name: string;
    player_department: string;
    participant_type: string;
    created_at: string;
  }[];
  rounds: {
    round_id: string;
    session_id: string;
    player_name: string;
    player_department: string;
    department: string;
    grid_size: number;
    tiles_used: number;
    score: number;
    status: string;
    updated_at: string;
  }[];
  department_standings: DepartmentStanding[];
}

export interface ActiveRoundSummary {
  round_id: string;
  player_name: string;
  department: string;
  grid_size: number;
  total_tiles: number;
  tiles_revealed: number;
  score: number;
  remaining_seconds: number;
  status: string;
}

export interface DepartmentStanding {
  department: string;
  total_score: number;
  wins: number;
  participants: number;
  best_score: number;
}

export interface HostState {
  session_id: string;
  teams: string[];
  active_count?: number;
  active_round: ActiveRoundSummary | null;
  active_rounds?: ActiveRoundSummary[];
  leaderboard: LeaderboardRow[];
  department_standings?: DepartmentStanding[];
  config: GameConfig;
}
