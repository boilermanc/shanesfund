export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];
type ForeignKey<Table extends string, Column extends string, Target extends string> = {
  foreignKeyName: `${Table}_${Column}_fkey`;
  columns: [Column];
  referencedRelation: Target;
  referencedColumns: ['id'];
  isOneToOne: false;
};

export interface SplitReviewRecord {
  id: string;
  created_at: string;
  status: 'pending' | 'approved' | 'manual_review' | 'superseded';
  reason: 'no_reviewers' | 'dispute' | 'unverified' | 'changed' | null;
  required_approvals: number;
  approvals: number;
  can_vote: boolean;
  rows: {
    user_id: string;
    display_name: string;
    added: boolean;
    receipt?: { amount: number; received_at: string; recorded_at: string } | null;
    original: number | null;
    proposed: number | null;
    paid: number | null;
  }[];
}

export interface Database {
  public: {
    Tables: {
      jackpot_estimates: {
        Relationships: [];
        Row: { game_type: 'powerball' | 'mega_millions'; amount: number; updated_at: string };
        Insert: never;
        Update: never;
      };
      winning_shares: {
        Relationships: [ForeignKey<'winning_shares', 'winning_id', 'winnings'>, ForeignKey<'winning_shares', 'user_id', 'users'>];
        Row: { winning_id: string; user_id: string; amount: number | null };
        Insert: never;
        Update: never;
      };
      users: {
        Relationships: [];
        Row: {
          id: string;
          email: string;
          display_name: string | null;
          avatar_url: string | null;
          subscription_tier: 'free' | 'premium' | 'pro';
          subscription_status: 'active' | 'inactive' | 'canceled' | 'past_due';
          stripe_customer_id: string | null;
          onboarding_completed: boolean;
          notification_preferences: Json;
          savings_goal: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          email: string;
          display_name?: string | null;
          avatar_url?: string | null;
          subscription_tier?: 'free' | 'premium' | 'pro';
          subscription_status?: 'active' | 'inactive' | 'canceled' | 'past_due';
          stripe_customer_id?: string | null;
          onboarding_completed?: boolean;
          notification_preferences?: Json;
          savings_goal?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          display_name?: string | null;
          avatar_url?: string | null;
          subscription_tier?: 'free' | 'premium' | 'pro';
          subscription_status?: 'active' | 'inactive' | 'canceled' | 'past_due';
          stripe_customer_id?: string | null;
          onboarding_completed?: boolean;
          notification_preferences?: Json;
          savings_goal?: number | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      pools: {
        Relationships: [ForeignKey<'pools', 'captain_id', 'users'>];
        Row: {
          id: string;
          name: string;
          description: string | null;
          game_type: 'powerball' | 'mega_millions';
          captain_id: string;
          invite_code: string;
          is_private: boolean;
          contribution_amount: number;
          status: 'active' | 'archived' | 'completed';
          settings: Json;
          total_collected: number;
          total_winnings: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          game_type: 'powerball' | 'mega_millions';
          captain_id: string;
          invite_code?: string;
          is_private?: boolean;
          contribution_amount?: number;
          status?: 'active' | 'archived' | 'completed';
          settings?: Json;
          total_collected?: number;
          total_winnings?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
          game_type?: 'powerball' | 'mega_millions';
          captain_id?: string;
          invite_code?: string;
          is_private?: boolean;
          contribution_amount?: number;
          status?: 'active' | 'archived' | 'completed';
          settings?: Json;
          total_collected?: number;
          total_winnings?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      pool_members: {
        Relationships: [ForeignKey<'pool_members', 'user_id', 'users'>, ForeignKey<'pool_members', 'pool_id', 'pools'>];
        Row: {
          id: string;
          pool_id: string;
          user_id: string;
          role: 'captain' | 'member';
          joined_at: string;
        };
        Insert: {
          id?: string;
          pool_id: string;
          user_id: string;
          role?: 'captain' | 'member';
          joined_at?: string;
        };
        Update: {
          id?: string;
          pool_id?: string;
          user_id?: string;
          role?: 'captain' | 'member';
          joined_at?: string;
        };
      };
      tickets: {
        Relationships: [ForeignKey<'tickets', 'pool_id', 'pools'>, ForeignKey<'tickets', 'entered_by', 'users'>];
        Row: {
          id: string;
          pool_id: string;
          game_type: 'powerball' | 'mega_millions';
          numbers: number[];
          bonus_number: number;
          jurisdiction: 'CA' | 'fixed' | null;
          multiplier: number | null;
          draw_date: string;
          image_url: string | null;
          entered_by: string;
          entry_method: 'scan' | 'manual';
          checked: boolean;
          is_winner: boolean;
          ticket_group_id: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          pool_id: string;
          game_type: 'powerball' | 'mega_millions';
          numbers: number[];
          bonus_number: number;
          jurisdiction?: 'CA' | 'fixed' | null;
          multiplier?: number | null;
          draw_date: string;
          image_url?: string | null;
          entered_by: string;
          entry_method: 'scan' | 'manual';
          checked?: boolean;
          is_winner?: boolean;
          ticket_group_id?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          pool_id?: string;
          game_type?: 'powerball' | 'mega_millions';
          numbers?: number[];
          bonus_number?: number;
          jurisdiction?: 'CA' | 'fixed' | null;
          multiplier?: number | null;
          draw_date?: string;
          image_url?: string | null;
          entered_by?: string;
          entry_method?: 'scan' | 'manual';
          checked?: boolean;
          is_winner?: boolean;
          ticket_group_id?: string | null;
          created_at?: string;
        };
      };
      contributions: {
        Relationships: [ForeignKey<'contributions', 'pool_id', 'pools'>, ForeignKey<'contributions', 'user_id', 'users'>];
        Row: {
          id: string;
          pool_id: string;
          user_id: string;
          ticket_id: string | null;
          amount: number;
          paid: boolean;
          paid_at: string | null;
          draw_date: string;
          status: 'pending' | 'confirmed' | 'rejected';
          submitted_at: string | null;
          amount_due: number | null;
          missed_payment_status: 'confirmed' | 'review_required' | null;
          confirmed_by: string | null;
          confirmed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          pool_id: string;
          user_id: string;
          ticket_id?: string | null;
          amount: number;
          paid?: boolean;
          paid_at?: string | null;
          draw_date: string;
          status?: 'pending' | 'confirmed' | 'rejected';
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          pool_id?: string;
          user_id?: string;
          ticket_id?: string | null;
          amount?: number;
          paid?: boolean;
          paid_at?: string | null;
          draw_date?: string;
          status?: 'pending' | 'confirmed' | 'rejected';
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          created_at?: string;
        };
      };
      winnings: {
        Relationships: [ForeignKey<'winnings', 'ticket_id', 'tickets'>, ForeignKey<'winnings', 'pool_id', 'pools'>];
        Row: {
          has_allocation: boolean;
          split_status: 'legacy' | 'awaiting_confirmation' | 'no_eligible_payments' | 'allocated';
          id: string;
          ticket_id: string;
          pool_id: string;
          prize_amount: number | null;
          prize_tier: 'jackpot' | 'match_5' | 'match_4_bonus' | 'match_4' | 'match_3_bonus' | 'match_3' | 'match_2_bonus' | 'match_1_bonus' | 'match_bonus';
          numbers_matched: number;
          bonus_matched: boolean;
          per_member_share: number | null;
          contributing_members: number | null;
          claimed: boolean;
          draw_date: string;
          detected_at: string;
        };
        Insert: {
          id?: string;
          ticket_id: string;
          pool_id: string;
          prize_amount: number | null;
          prize_tier: 'jackpot' | 'match_5' | 'match_4_bonus' | 'match_4' | 'match_3_bonus' | 'match_3' | 'match_2_bonus' | 'match_1_bonus' | 'match_bonus';
          numbers_matched: number;
          bonus_matched?: boolean;
          per_member_share?: number | null;
          contributing_members?: number | null;
          claimed?: boolean;
          draw_date: string;
          detected_at?: string;
        };
        Update: {
          id?: string;
          ticket_id?: string;
          pool_id?: string;
          prize_amount?: number | null;
          prize_tier?: 'jackpot' | 'match_5' | 'match_4_bonus' | 'match_4' | 'match_3_bonus' | 'match_3' | 'match_2_bonus' | 'match_1_bonus' | 'match_bonus';
          numbers_matched?: number;
          bonus_matched?: boolean;
          per_member_share?: number | null;
          contributing_members?: number | null;
          claimed?: boolean;
          draw_date?: string;
          detected_at?: string;
        };
      };
      friends: {
        Relationships: [ForeignKey<'friends', 'user_id', 'users'>, ForeignKey<'friends', 'friend_id', 'users'>];
        Row: {
          id: string;
          user_id: string;
          friend_id: string;
          status: 'pending' | 'accepted' | 'blocked';
          created_at: string;
          accepted_at: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          friend_id: string;
          status?: 'pending' | 'accepted' | 'blocked';
          created_at?: string;
          accepted_at?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          friend_id?: string;
          status?: 'pending' | 'accepted' | 'blocked';
          created_at?: string;
          accepted_at?: string | null;
        };
      };
      notifications: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          type: 'win' | 'invite' | 'payment' | 'reminder' | 'friend_request' | 'pool_update' | 'system';
          title: string;
          message: string;
          data: Json;
          read: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          type: 'win' | 'invite' | 'payment' | 'reminder' | 'friend_request' | 'pool_update' | 'system';
          title: string;
          message: string;
          data?: Json;
          read?: boolean;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          type?: 'win' | 'invite' | 'payment' | 'reminder' | 'friend_request' | 'pool_update' | 'system';
          title?: string;
          message?: string;
          data?: Json;
          read?: boolean;
          created_at?: string;
        };
      };
      subscriptions: {
        Relationships: [];
        Row: {
          id: string;
          user_id: string;
          stripe_subscription_id: string;
          stripe_price_id: string;
          plan_tier: 'premium' | 'pro';
          billing_period: 'monthly' | 'annual';
          status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete';
          current_period_start: string;
          current_period_end: string;
          cancel_at_period_end: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          stripe_subscription_id: string;
          stripe_price_id: string;
          plan_tier: 'premium' | 'pro';
          billing_period: 'monthly' | 'annual';
          status: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete';
          current_period_start: string;
          current_period_end: string;
          cancel_at_period_end?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          stripe_subscription_id?: string;
          stripe_price_id?: string;
          plan_tier?: 'premium' | 'pro';
          billing_period?: 'monthly' | 'annual';
          status?: 'active' | 'canceled' | 'past_due' | 'trialing' | 'incomplete';
          current_period_start?: string;
          current_period_end?: string;
          cancel_at_period_end?: boolean;
          created_at?: string;
          updated_at?: string;
        };
      };
      waitlist: {
        Relationships: [];
        Row: {
          id: string;
          email: string;
          first_name: string | null;
          referral_source: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          first_name?: string | null;
          referral_source?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          first_name?: string | null;
          referral_source?: string | null;
          created_at?: string;
        };
      };
      lottery_draws: {
        Relationships: [];
        Row: {
          needs_review: boolean;
          id: string;
          game_type: 'powerball' | 'mega_millions';
          draw_date: string;
          winning_numbers: number[];
          bonus_number: number;
          multiplier: number | null;
          jackpot_amount: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          game_type: 'powerball' | 'mega_millions';
          draw_date: string;
          winning_numbers: number[];
          bonus_number: number;
          multiplier?: number | null;
          jackpot_amount?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          game_type?: 'powerball' | 'mega_millions';
          draw_date?: string;
          winning_numbers?: number[];
          bonus_number?: number;
          multiplier?: number | null;
          jackpot_amount?: number | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      activity_log: {
        Relationships: [ForeignKey<'activity_log', 'user_id', 'users'>, ForeignKey<'activity_log', 'pool_id', 'pools'>];
        Row: {
          id: string;
          user_id: string | null;
          pool_id: string | null;
          action: string;
          details: Json;
          ip_address: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          pool_id?: string | null;
          action: string;
          details?: Json;
          ip_address?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string | null;
          pool_id?: string | null;
          action?: string;
          details?: Json;
          ip_address?: string | null;
          created_at?: string;
        };
      };
      api_logs: {
        Relationships: [ForeignKey<'api_logs', 'api_connection_id', 'api_connections'>];
        Row: {
          id: string;
          api_connection_id: string | null;
          endpoint: string;
          method: string;
          request_body: Json;
          response_status: number | null;
          response_body: Json;
          response_time_ms: number | null;
          success: boolean;
          error_message: string | null;
          triggered_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          api_connection_id?: string | null;
          endpoint: string;
          method?: string;
          request_body?: Json;
          response_status?: number | null;
          response_body?: Json;
          response_time_ms?: number | null;
          success?: boolean;
          error_message?: string | null;
          triggered_by?: string | null;
          created_at?: string;
        };
        Update: {
          id?: string;
          api_connection_id?: string | null;
          endpoint?: string;
          method?: string;
          request_body?: Json;
          response_status?: number | null;
          response_body?: Json;
          response_time_ms?: number | null;
          success?: boolean;
          error_message?: string | null;
          triggered_by?: string | null;
          created_at?: string;
        };
      };
      api_connections: {
        Relationships: [];
        Row: {
          id: string;
          name: string;
          provider: string;
          base_url: string;
          api_key: string;
          additional_config: Json;
          is_active: boolean;
          last_tested_at: string | null;
          last_test_success: boolean | null;
          last_test_message: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          provider: string;
          base_url: string;
          api_key: string;
          additional_config?: Json;
          is_active?: boolean;
          last_tested_at?: string | null;
          last_test_success?: boolean | null;
          last_test_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          provider?: string;
          base_url?: string;
          api_key?: string;
          additional_config?: Json;
          is_active?: boolean;
          last_tested_at?: string | null;
          last_test_success?: boolean | null;
          last_test_message?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      admin_users: {
        Relationships: [];
        Row: {
          id: string;
          email: string;
          role: 'super_admin' | 'admin' | 'viewer';
          permissions: Json;
          is_active: boolean;
          last_login_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          email: string;
          role?: 'super_admin' | 'admin' | 'viewer';
          permissions?: Json;
          is_active?: boolean;
          last_login_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          email?: string;
          role?: 'super_admin' | 'admin' | 'viewer';
          permissions?: Json;
          is_active?: boolean;
          last_login_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
      };
      email_templates: {
        Relationships: [];
        Row: {
          id: string;
          name: string;
          subject: string;
          html_body: string;
          variables: string[];
          description: string | null;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          subject: string;
          html_body: string;
          variables?: string[];
          description?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          subject?: string;
          html_body?: string;
          variables?: string[];
          description?: string | null;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
      };
      email_logs: {
        Relationships: [];
        Row: {
          id: string;
          template_id: string | null;
          template_name: string | null;
          to_email: string;
          from_email: string;
          subject: string;
          html_body: string;
          variables: Json;
          resend_message_id: string | null;
          status: 'pending' | 'sent' | 'failed';
          error_message: string | null;
          triggered_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          template_id?: string | null;
          template_name?: string | null;
          to_email: string;
          from_email?: string;
          subject: string;
          html_body: string;
          variables?: Json;
          resend_message_id?: string | null;
          status?: 'pending' | 'sent' | 'failed';
          error_message?: string | null;
          triggered_by?: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          template_id?: string | null;
          template_name?: string | null;
          to_email?: string;
          from_email?: string;
          subject?: string;
          html_body?: string;
          variables?: Json;
          resend_message_id?: string | null;
          status?: 'pending' | 'sent' | 'failed';
          error_message?: string | null;
          triggered_by?: string;
          created_at?: string;
        };
      };
      contact_messages: {
        Relationships: [];
        Row: {
          id: string;
          name: string;
          email: string;
          subject: string;
          message: string;
          status: 'new' | 'read' | 'replied' | 'archived';
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          email: string;
          subject: string;
          message: string;
          status?: 'new' | 'read' | 'replied' | 'archived';
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          email?: string;
          subject?: string;
          message?: string;
          status?: 'new' | 'read' | 'replied' | 'archived';
          created_at?: string;
        };
      };
      contact_submissions: {
        Relationships: [];
        Row: {
          id: string;
          name: string;
          email: string;
          subject: string;
          message: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          email: string;
          subject: string;
          message: string;
          created_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          email?: string;
          subject?: string;
          message?: string;
          created_at?: string;
        };
      };
      config_settings: {
        Relationships: [];
        Row: {
          id: string;
          category: string;
          key: string;
          value: string | null;
          data_type: string;
          description: string | null;
          is_sensitive: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          category: string;
          key: string;
          value?: string | null;
          data_type?: string;
          description?: string | null;
          is_sensitive?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          category?: string;
          key?: string;
          value?: string | null;
          data_type?: string;
          description?: string | null;
          is_sensitive?: boolean;
          created_at?: string;
          updated_at?: string;
        };
      };
      syndicates: {
        Relationships: [ForeignKey<'syndicates', 'creator_id', 'users'>];
        Row: {
          id: string;
          name: string;
          description: string | null;
          creator_id: string;
          color: string;
          emoji: string | null;
          member_count: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          description?: string | null;
          creator_id: string;
          color?: string;
          emoji?: string | null;
          member_count?: number;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          name?: string;
          description?: string | null;
          creator_id?: string;
          color?: string;
          emoji?: string | null;
          member_count?: number;
          created_at?: string;
          updated_at?: string;
        };
      };
      syndicate_members: {
        Relationships: [ForeignKey<'syndicate_members', 'user_id', 'users'>, ForeignKey<'syndicate_members', 'syndicate_id', 'syndicates'>];
        Row: {
          id: string;
          syndicate_id: string;
          user_id: string;
          role: 'owner' | 'member';
          joined_at: string;
        };
        Insert: {
          id?: string;
          syndicate_id: string;
          user_id: string;
          role?: 'owner' | 'member';
          joined_at?: string;
        };
        Update: {
          id?: string;
          syndicate_id?: string;
          user_id?: string;
          role?: 'owner' | 'member';
          joined_at?: string;
        };
      };
    };
    Views: {
      admin_dashboard_stats: {
        Row: {
          total_users: number; new_users_today: number; new_users_week: number; active_pools: number;
          tickets_today: number; total_winning_tickets: number; total_winnings_amount: number;
          waitlist_signups: number; api_calls_today: number; api_failures_today: number;
        };
        Relationships: [];
      };
      api_health_summary: {
        Row: {
          id: string; name: string; provider: string; is_active: boolean;
          last_tested_at: string | null; last_test_success: boolean | null;
          calls_24h: number; success_24h: number; avg_response_ms_24h: number | null;
        };
        Relationships: [];
      };
    };
    Functions: {
      get_split_reviews: {
        Args: { p_pool_id: string; p_draw_date: string };
        Returns: SplitReviewRecord[];
      };
      vote_split_review: {
        Args: { p_review_id: string; p_approve: boolean };
        Returns: 'pending' | 'approved' | 'manual_review';
      };
      initialize_split_payouts: {
        Args: { p_review_id: string; p_original_paid: boolean };
        Returns: boolean;
      };
      record_split_payout: {
        Args: { p_review_id: string; p_user_id: string; p_paid_amount: number; p_expected_paid: number | null };
        Returns: boolean;
      };
      get_draw_payment_members: {
        Args: { p_pool_id: string; p_draw_date: string };
        Returns: { user_id: string; display_name: string | null; joined_at: string; amount_due: number }[];
      };
      record_missed_payment: {
        Args: {
          p_pool_id: string;
          p_user_id: string;
          p_draw_date: string;
          p_paid_at: string;
          p_method: string;
          p_verification: string;
          p_expected_amount: number;
        };
        Returns: 'confirmed' | 'review_required';
      };
      send_contribution_reminders: { Args: { p_pool_id: string; p_draw_date: string }; Returns: number };
      get_inner_circle_wealth: { Args: Record<string, never>; Returns: number };
      is_admin: { Args: Record<string, never>; Returns: boolean };
      get_notification_counts: {
        Args: Record<string, never>;
        Returns: { type: string; count: number }[];
      };
      create_pool_with_captain: {
        Args: {
          p_name: string;
          p_game_type: string;
          p_captain_id: string;
          p_is_private?: boolean;
          p_contribution_amount?: number;
          p_description?: string | null;
          p_settings?: Json;
        };
        Returns: Database['public']['Tables']['pools']['Row'][];
      };
      create_syndicate_with_owner: {
        Args: {
          p_name: string;
          p_creator_id: string;
          p_description?: string | null;
          p_color?: string;
          p_emoji?: string | null;
        };
        Returns: Database['public']['Tables']['syndicates']['Row'][];
      };
    };
  };
}
// Helper types for easier usage
export type Tables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Row'];
export type InsertTables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Insert'];
export type UpdateTables<T extends keyof Database['public']['Tables']> = Database['public']['Tables'][T]['Update'];
// Convenience type aliases
export type User = Tables<'users'>;
export type Pool = Tables<'pools'>;
export type PoolMember = Tables<'pool_members'>;
export type Ticket = Tables<'tickets'>;
export type Contribution = Tables<'contributions'>;
export type Winning = Tables<'winnings'>;
export type Friend = Tables<'friends'>;
export type Notification = Tables<'notifications'>;
export type Subscription = Tables<'subscriptions'>;
export type WaitlistEntry = Tables<'waitlist'>;
export type LotteryDraw = Tables<'lottery_draws'>;
export type ActivityLog = Tables<'activity_log'>;
export type ApiLog = Tables<'api_logs'>;
export type ApiConnection = Tables<'api_connections'>;
export type AdminUser = Tables<'admin_users'>;
export type ContactMessage = Tables<'contact_messages'>;
export type ContactSubmission = Tables<'contact_submissions'>;
export type EmailTemplate = Tables<'email_templates'>;
export type EmailLog = Tables<'email_logs'>;
export type Syndicate = Tables<'syndicates'>;
export type SyndicateMember = Tables<'syndicate_members'>;
export type ConfigSetting = Tables<'config_settings'>;

// Joined query types (Supabase select with FK joins)

export interface PoolMemberWithUser extends PoolMember {
  users: Pick<User, 'id' | 'display_name' | 'avatar_url' | 'email'> | null;
}

export interface TicketWithUser extends Ticket {
  users: { display_name: string | null } | null;
}

export interface FriendWithUser extends Friend {
  users: Pick<User, 'id' | 'display_name' | 'avatar_url' | 'email'> | null;
}

export interface SyndicateMemberWithUser extends SyndicateMember {
  users: Pick<User, 'id' | 'display_name' | 'avatar_url' | 'email'> | null;
}

export interface ContributionWithUser extends Contribution {
  users: Pick<User, 'id' | 'display_name' | 'avatar_url' | 'email'> | null;
}

export interface WinningWithTicket extends Winning {
  tickets: { numbers: number[]; bonus_number: number; game_type: string } | null;
}

// UI display types (not direct DB rows)

export interface Activity {
  id: string;
  type: 'scan' | 'join' | 'win' | 'contribution';
  user_name: string;
  content: string;
  time: string;
  avatar?: string;
}

export interface DisplayPool {
  id: string;
  name: string;
  captain_id: string;
  total_jackpot: number;
  current_pool_value: number;
  participants_count: number;
  draw_date: string;
  status: string;
  game_type: 'powerball' | 'mega_millions';
  contribution_amount: number;
  members_count: number;
  total_winnings: number;
}
