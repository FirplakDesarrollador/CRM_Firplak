// Generado por scripts/gen-types-local.mjs a partir de supabase/migrations. No editar a mano.
export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  __InternalSupabase: {
    PostgrestVersion: "13.0.5"
  }
  public: {
    Tables: {
      account_delivery_points: {
        Row: {
          account_id: string
          address: string
          city: string
          contact_id: string | null
          created_at: string
          created_by: string | null
          department: string | null
          id: string
          is_active: boolean
          is_default: boolean
          name: string
          point_type: string
          sap_code: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          address: string
          city: string
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          department?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          name: string
          point_type?: string
          sap_code?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          address?: string
          city?: string
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          department?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          name?: string
          point_type?: string
          sap_code?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_delivery_points_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_delivery_points_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_delivery_points_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      account_team_members: {
        Row: {
          account_access: string
          account_id: string
          case_access: string
          contact_access: string
          created_at: string
          created_by: string | null
          id: string
          opportunity_access: string
          team_role: string
          user_id: string
        }
        Insert: {
          account_access?: string
          account_id: string
          case_access?: string
          contact_access?: string
          created_at?: string
          created_by?: string | null
          id?: string
          opportunity_access?: string
          team_role?: string
          user_id: string
        }
        Update: {
          account_access?: string
          account_id?: string
          case_access?: string
          contact_access?: string
          created_at?: string
          created_by?: string | null
          id?: string
          opportunity_access?: string
          team_role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "account_team_members_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_team_members_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "account_team_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      accounts: {
        Row: {
          account_number: string
          account_type: string
          annual_revenue: number | null
          billing_city: string | null
          billing_country: string | null
          billing_cutoff_day: number | null
          billing_state: string | null
          billing_street: string | null
          business_unit: string
          created_at: string
          created_by: string | null
          custom_fields: Json
          description: string | null
          destination_port: string | null
          einvoice_email: string | null
          email: string | null
          employees: number | null
          id: string
          incoterm: string | null
          industry: string | null
          is_demo: boolean
          market: string | null
          name: string
          owner_id: string | null
          parent_account_id: string | null
          payment_terms: string | null
          phone: string | null
          port_of_loading: string | null
          price_book_id: string | null
          rating: string | null
          sap_card_code: string | null
          sap_cost_center: string | null
          segment: string | null
          shipping_city: string | null
          shipping_country: string | null
          shipping_state: string | null
          shipping_street: string | null
          tax_id: string | null
          transport_type: string | null
          unit_sibling_id: string | null
          updated_at: string
          website: string | null
          zone: string | null
        }
        Insert: {
          account_number?: string
          account_type?: string
          annual_revenue?: number | null
          billing_city?: string | null
          billing_country?: string | null
          billing_cutoff_day?: number | null
          billing_state?: string | null
          billing_street?: string | null
          business_unit?: string
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          destination_port?: string | null
          einvoice_email?: string | null
          email?: string | null
          employees?: number | null
          id?: string
          incoterm?: string | null
          industry?: string | null
          is_demo?: boolean
          market?: string | null
          name: string
          owner_id?: string | null
          parent_account_id?: string | null
          payment_terms?: string | null
          phone?: string | null
          port_of_loading?: string | null
          price_book_id?: string | null
          rating?: string | null
          sap_card_code?: string | null
          sap_cost_center?: string | null
          segment?: string | null
          shipping_city?: string | null
          shipping_country?: string | null
          shipping_state?: string | null
          shipping_street?: string | null
          tax_id?: string | null
          transport_type?: string | null
          unit_sibling_id?: string | null
          updated_at?: string
          website?: string | null
          zone?: string | null
        }
        Update: {
          account_number?: string
          account_type?: string
          annual_revenue?: number | null
          billing_city?: string | null
          billing_country?: string | null
          billing_cutoff_day?: number | null
          billing_state?: string | null
          billing_street?: string | null
          business_unit?: string
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          destination_port?: string | null
          einvoice_email?: string | null
          email?: string | null
          employees?: number | null
          id?: string
          incoterm?: string | null
          industry?: string | null
          is_demo?: boolean
          market?: string | null
          name?: string
          owner_id?: string | null
          parent_account_id?: string | null
          payment_terms?: string | null
          phone?: string | null
          port_of_loading?: string | null
          price_book_id?: string | null
          rating?: string | null
          sap_card_code?: string | null
          sap_cost_center?: string | null
          segment?: string | null
          shipping_city?: string | null
          shipping_country?: string | null
          shipping_state?: string | null
          shipping_street?: string | null
          tax_id?: string | null
          transport_type?: string | null
          unit_sibling_id?: string | null
          updated_at?: string
          website?: string | null
          zone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "accounts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_parent_account_id_fkey"
            columns: ["parent_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_price_book_id_fkey"
            columns: ["price_book_id"]
            isOneToOne: false
            referencedRelation: "price_books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "accounts_unit_sibling_id_fkey"
            columns: ["unit_sibling_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
        ]
      }
      activities: {
        Row: {
          account_id: string | null
          activity_type: string
          call_result: string | null
          case_id: string | null
          completed_at: string | null
          contact_id: string | null
          created_at: string
          created_by: string | null
          custom_fields: Json
          delivery_point_id: string | null
          description: string | null
          due_date: string | null
          duration_minutes: number | null
          email_cc: string | null
          email_delivery: string | null
          email_provider_id: string | null
          email_to: string | null
          end_at: string | null
          focus_lines: string[]
          id: string
          is_demo: boolean
          lead_id: string | null
          location: string | null
          opportunity_id: string | null
          owner_id: string | null
          parent_activity_id: string | null
          priority: string
          start_at: string | null
          started_at: string | null
          status: string
          subject: string
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          activity_type: string
          call_result?: string | null
          case_id?: string | null
          completed_at?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          delivery_point_id?: string | null
          description?: string | null
          due_date?: string | null
          duration_minutes?: number | null
          email_cc?: string | null
          email_delivery?: string | null
          email_provider_id?: string | null
          email_to?: string | null
          end_at?: string | null
          focus_lines?: string[]
          id?: string
          is_demo?: boolean
          lead_id?: string | null
          location?: string | null
          opportunity_id?: string | null
          owner_id?: string | null
          parent_activity_id?: string | null
          priority?: string
          start_at?: string | null
          started_at?: string | null
          status?: string
          subject: string
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          activity_type?: string
          call_result?: string | null
          case_id?: string | null
          completed_at?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          delivery_point_id?: string | null
          description?: string | null
          due_date?: string | null
          duration_minutes?: number | null
          email_cc?: string | null
          email_delivery?: string | null
          email_provider_id?: string | null
          email_to?: string | null
          end_at?: string | null
          focus_lines?: string[]
          id?: string
          is_demo?: boolean
          lead_id?: string | null
          location?: string | null
          opportunity_id?: string | null
          owner_id?: string | null
          parent_activity_id?: string | null
          priority?: string
          start_at?: string | null
          started_at?: string | null
          status?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "activities_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_case_id_fkey"
            columns: ["case_id"]
            isOneToOne: false
            referencedRelation: "cases"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_delivery_point_id_fkey"
            columns: ["delivery_point_id"]
            isOneToOne: false
            referencedRelation: "account_delivery_points"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "activities_parent_activity_id_fkey"
            columns: ["parent_activity_id"]
            isOneToOne: false
            referencedRelation: "activities"
            referencedColumns: ["id"]
          },
        ]
      }
      alert_settings: {
        Row: {
          enabled: boolean
          id: number
          last_run_at: string | null
          last_run_count: number | null
          notify_overdue_close: boolean
          notify_overdue_tasks: boolean
          notify_stale: boolean
          stale_days: number
        }
        Insert: {
          enabled?: boolean
          id?: number
          last_run_at?: string | null
          last_run_count?: number | null
          notify_overdue_close?: boolean
          notify_overdue_tasks?: boolean
          notify_stale?: boolean
          stale_days?: number
        }
        Update: {
          enabled?: boolean
          id?: number
          last_run_at?: string | null
          last_run_count?: number | null
          notify_overdue_close?: boolean
          notify_overdue_tasks?: boolean
          notify_stale?: boolean
          stale_days?: number
        }
        Relationships: [
        ]
      }
      approval_processes: {
        Row: {
          approve_updates: Json
          conditions: Json
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          lock_record: boolean
          name: string
          object: string
          reject_updates: Json
          sort_order: number
          submit_updates: Json
          updated_at: string
        }
        Insert: {
          approve_updates?: Json
          conditions?: Json
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          lock_record?: boolean
          name: string
          object: string
          reject_updates?: Json
          sort_order?: number
          submit_updates?: Json
          updated_at?: string
        }
        Update: {
          approve_updates?: Json
          conditions?: Json
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          lock_record?: boolean
          name?: string
          object?: string
          reject_updates?: Json
          sort_order?: number
          submit_updates?: Json
          updated_at?: string
        }
        Relationships: [
        ]
      }
      approval_request_steps: {
        Row: {
          approver_id: string | null
          comment: string | null
          created_at: string
          decided_at: string | null
          decided_by: string | null
          id: string
          request_id: string
          status: string
          step_name: string
          step_order: number
        }
        Insert: {
          approver_id?: string | null
          comment?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          request_id: string
          status?: string
          step_name: string
          step_order: number
        }
        Update: {
          approver_id?: string | null
          comment?: string | null
          created_at?: string
          decided_at?: string | null
          decided_by?: string | null
          id?: string
          request_id?: string
          status?: string
          step_name?: string
          step_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "approval_request_steps_approver_id_fkey"
            columns: ["approver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_request_steps_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_request_steps_request_id_fkey"
            columns: ["request_id"]
            isOneToOne: false
            referencedRelation: "approval_requests"
            referencedColumns: ["id"]
          },
        ]
      }
      approval_requests: {
        Row: {
          approver_id: string | null
          current_step: number | null
          current_step_name: string | null
          decided_at: string | null
          decided_by: string | null
          decision_comment: string | null
          id: string
          lock_record: boolean
          object: string
          process_id: string | null
          process_name: string
          record_id: string
          record_name: string | null
          status: string
          submit_comment: string | null
          submitted_at: string
          submitted_by: string | null
        }
        Insert: {
          approver_id?: string | null
          current_step?: number | null
          current_step_name?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_comment?: string | null
          id?: string
          lock_record?: boolean
          object: string
          process_id?: string | null
          process_name: string
          record_id: string
          record_name?: string | null
          status?: string
          submit_comment?: string | null
          submitted_at?: string
          submitted_by?: string | null
        }
        Update: {
          approver_id?: string | null
          current_step?: number | null
          current_step_name?: string | null
          decided_at?: string | null
          decided_by?: string | null
          decision_comment?: string | null
          id?: string
          lock_record?: boolean
          object?: string
          process_id?: string | null
          process_name?: string
          record_id?: string
          record_name?: string | null
          status?: string
          submit_comment?: string | null
          submitted_at?: string
          submitted_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "approval_requests_approver_id_fkey"
            columns: ["approver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_process_id_fkey"
            columns: ["process_id"]
            isOneToOne: false
            referencedRelation: "approval_processes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_requests_submitted_by_fkey"
            columns: ["submitted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      approval_steps: {
        Row: {
          approver_id: string | null
          approver_type: string
          conditions: Json
          id: string
          name: string
          process_id: string
          step_order: number
        }
        Insert: {
          approver_id?: string | null
          approver_type?: string
          conditions?: Json
          id?: string
          name: string
          process_id: string
          step_order: number
        }
        Update: {
          approver_id?: string | null
          approver_type?: string
          conditions?: Json
          id?: string
          name?: string
          process_id?: string
          step_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "approval_steps_approver_id_fkey"
            columns: ["approver_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "approval_steps_process_id_fkey"
            columns: ["process_id"]
            isOneToOne: false
            referencedRelation: "approval_processes"
            referencedColumns: ["id"]
          },
        ]
      }
      automation_rules: {
        Row: {
          actions: Json
          conditions: Json
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          last_run_at: string | null
          name: string
          object: string
          run_count: number
          schedule_field: string | null
          schedule_offset_days: number
          sort_order: number
          trigger_on: string
          updated_at: string
          watch_field: string | null
        }
        Insert: {
          actions?: Json
          conditions?: Json
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          last_run_at?: string | null
          name: string
          object: string
          run_count?: number
          schedule_field?: string | null
          schedule_offset_days?: number
          sort_order?: number
          trigger_on?: string
          updated_at?: string
          watch_field?: string | null
        }
        Update: {
          actions?: Json
          conditions?: Json
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          last_run_at?: string | null
          name?: string
          object?: string
          run_count?: number
          schedule_field?: string | null
          schedule_offset_days?: number
          sort_order?: number
          trigger_on?: string
          updated_at?: string
          watch_field?: string | null
        }
        Relationships: [
        ]
      }
      automation_runs: {
        Row: {
          executed_at: string
          record_id: string
          rule_id: string
          target_date: string
        }
        Insert: {
          executed_at?: string
          record_id: string
          rule_id: string
          target_date: string
        }
        Update: {
          executed_at?: string
          record_id?: string
          rule_id?: string
          target_date?: string
        }
        Relationships: [
          {
            foreignKeyName: "automation_runs_rule_id_fkey"
            columns: ["rule_id"]
            isOneToOne: false
            referencedRelation: "automation_rules"
            referencedColumns: ["id"]
          },
        ]
      }
      budget_rates: {
        Row: {
          rate: number
          updated_at: string
          updated_by: string | null
          year: number
        }
        Insert: {
          rate: number
          updated_at?: string
          updated_by?: string | null
          year: number
        }
        Update: {
          rate?: number
          updated_at?: string
          updated_by?: string | null
          year?: number
        }
        Relationships: [
          {
            foreignKeyName: "budget_rates_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      campaign_members: {
        Row: {
          campaign_id: string
          contact_id: string | null
          created_at: string
          created_by: string | null
          has_responded: boolean | null
          id: string
          lead_id: string | null
          status: string
        }
        Insert: {
          campaign_id: string
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          has_responded?: never
          id?: string
          lead_id?: string | null
          status?: string
        }
        Update: {
          campaign_id?: string
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          has_responded?: never
          id?: string
          lead_id?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaign_members_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_members_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_members_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaign_members_lead_id_fkey"
            columns: ["lead_id"]
            isOneToOne: false
            referencedRelation: "leads"
            referencedColumns: ["id"]
          },
        ]
      }
      campaigns: {
        Row: {
          actual_cost: number | null
          budgeted_cost: number | null
          campaign_type: string
          created_at: string
          created_by: string | null
          custom_fields: Json
          description: string | null
          end_date: string | null
          expected_response: number | null
          expected_revenue: number | null
          id: string
          is_active: boolean
          is_demo: boolean
          name: string
          owner_id: string | null
          parent_id: string | null
          start_date: string | null
          status: string
          updated_at: string
        }
        Insert: {
          actual_cost?: number | null
          budgeted_cost?: number | null
          campaign_type?: string
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          end_date?: string | null
          expected_response?: number | null
          expected_revenue?: number | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          name: string
          owner_id?: string | null
          parent_id?: string | null
          start_date?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          actual_cost?: number | null
          budgeted_cost?: number | null
          campaign_type?: string
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          end_date?: string | null
          expected_response?: number | null
          expected_revenue?: number | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          name?: string
          owner_id?: string | null
          parent_id?: string | null
          start_date?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "campaigns_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "campaigns_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
        ]
      }
      cases: {
        Row: {
          account_id: string | null
          case_number: string
          case_type: string | null
          closed_at: string | null
          contact_id: string | null
          created_at: string
          created_by: string | null
          custom_fields: Json
          description: string | null
          id: string
          is_closed: boolean
          is_demo: boolean
          origin: string | null
          owner_id: string | null
          priority: string
          product_id: string | null
          reason: string | null
          resolution: string | null
          status: string
          subject: string
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          case_number?: string
          case_type?: string | null
          closed_at?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          id?: string
          is_closed?: boolean
          is_demo?: boolean
          origin?: string | null
          owner_id?: string | null
          priority?: string
          product_id?: string | null
          reason?: string | null
          resolution?: string | null
          status?: string
          subject: string
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          case_number?: string
          case_type?: string | null
          closed_at?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          id?: string
          is_closed?: boolean
          is_demo?: boolean
          origin?: string | null
          owner_id?: string | null
          priority?: string
          product_id?: string | null
          reason?: string | null
          resolution?: string | null
          status?: string
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "cases_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cases_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      co_municipalities: {
        Row: {
          city: string
          code: string
          department: string
        }
        Insert: {
          city: string
          code: string
          department: string
        }
        Update: {
          city?: string
          code?: string
          department?: string
        }
        Relationships: [
        ]
      }
      contact_accounts: {
        Row: {
          account_id: string
          contact_id: string
          created_at: string
          created_by: string | null
        }
        Insert: {
          account_id: string
          contact_id: string
          created_at?: string
          created_by?: string | null
        }
        Update: {
          account_id?: string
          contact_id?: string
          created_at?: string
          created_by?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contact_accounts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_accounts_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contact_accounts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          account_id: string | null
          birthdate: string | null
          contact_role: string | null
          created_at: string
          created_by: string | null
          custom_fields: Json
          department: string | null
          description: string | null
          do_not_call: boolean
          email: string | null
          email_opt_out: boolean
          first_name: string | null
          full_name: string | null
          id: string
          is_demo: boolean
          last_name: string
          lead_source: string | null
          mailing_city: string | null
          mailing_country: string | null
          mailing_state: string | null
          mailing_street: string | null
          mobile: string | null
          owner_id: string | null
          phone: string | null
          reports_to_id: string | null
          salutation: string | null
          title: string | null
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          birthdate?: string | null
          contact_role?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          department?: string | null
          description?: string | null
          do_not_call?: boolean
          email?: string | null
          email_opt_out?: boolean
          first_name?: string | null
          full_name?: never
          id?: string
          is_demo?: boolean
          last_name: string
          lead_source?: string | null
          mailing_city?: string | null
          mailing_country?: string | null
          mailing_state?: string | null
          mailing_street?: string | null
          mobile?: string | null
          owner_id?: string | null
          phone?: string | null
          reports_to_id?: string | null
          salutation?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          birthdate?: string | null
          contact_role?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          department?: string | null
          description?: string | null
          do_not_call?: boolean
          email?: string | null
          email_opt_out?: boolean
          first_name?: string | null
          full_name?: never
          id?: string
          is_demo?: boolean
          last_name?: string
          lead_source?: string | null
          mailing_city?: string | null
          mailing_country?: string | null
          mailing_state?: string | null
          mailing_street?: string | null
          mobile?: string | null
          owner_id?: string | null
          phone?: string | null
          reports_to_id?: string | null
          salutation?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "contacts_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_reports_to_id_fkey"
            columns: ["reports_to_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      countries: {
        Row: {
          code: string
          name: string
        }
        Insert: {
          code: string
          name: string
        }
        Update: {
          code?: string
          name?: string
        }
        Relationships: [
        ]
      }
      custom_field_definitions: {
        Row: {
          api_name: string
          created_at: string
          field_type: string
          help_text: string | null
          help_text_en: string | null
          id: string
          is_active: boolean
          is_required: boolean
          label: string
          label_en: string | null
          object: string
          option_labels_en: Json
          options: Json
          show_in_list: boolean
          sort_order: number
          updated_at: string
        }
        Insert: {
          api_name: string
          created_at?: string
          field_type: string
          help_text?: string | null
          help_text_en?: string | null
          id?: string
          is_active?: boolean
          is_required?: boolean
          label: string
          label_en?: string | null
          object: string
          option_labels_en?: Json
          options?: Json
          show_in_list?: boolean
          sort_order?: number
          updated_at?: string
        }
        Update: {
          api_name?: string
          created_at?: string
          field_type?: string
          help_text?: string | null
          help_text_en?: string | null
          id?: string
          is_active?: boolean
          is_required?: boolean
          label?: string
          label_en?: string | null
          object?: string
          option_labels_en?: Json
          options?: Json
          show_in_list?: boolean
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
        ]
      }
      customer_request_handlers: {
        Row: {
          channel: string
          created_at: string
          user_id: string
        }
        Insert: {
          channel: string
          created_at?: string
          user_id: string
        }
        Update: {
          channel?: string
          created_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_request_handlers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      customer_requests: {
        Row: {
          account_id: string
          decided_at: string | null
          decided_by: string | null
          decision_note: string | null
          id: string
          note: string | null
          requested_at: string
          requested_by: string
          sap_card_code: string | null
          status: string
        }
        Insert: {
          account_id: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          note?: string | null
          requested_at?: string
          requested_by?: string
          sap_card_code?: string | null
          status?: string
        }
        Update: {
          account_id?: string
          decided_at?: string | null
          decided_by?: string | null
          decision_note?: string | null
          id?: string
          note?: string | null
          requested_at?: string
          requested_by?: string
          sap_card_code?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "customer_requests_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: true
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_requests_decided_by_fkey"
            columns: ["decided_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "customer_requests_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      default_team_members: {
        Row: {
          access: string
          case_access: string
          contact_access: string
          created_at: string
          id: string
          object: string
          opportunity_access: string
          owner_id: string
          team_role: string
          user_id: string
        }
        Insert: {
          access?: string
          case_access?: string
          contact_access?: string
          created_at?: string
          id?: string
          object: string
          opportunity_access?: string
          owner_id?: string
          team_role?: string
          user_id: string
        }
        Update: {
          access?: string
          case_access?: string
          contact_access?: string
          created_at?: string
          id?: string
          object?: string
          opportunity_access?: string
          owner_id?: string
          team_role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "default_team_members_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "default_team_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      email_templates: {
        Row: {
          body: string
          category: string
          created_at: string
          id: string
          is_active: boolean
          is_shared: boolean
          name: string
          owner_id: string | null
          subject: string
          updated_at: string
        }
        Insert: {
          body?: string
          category?: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_shared?: boolean
          name: string
          owner_id?: string | null
          subject?: string
          updated_at?: string
        }
        Update: {
          body?: string
          category?: string
          created_at?: string
          id?: string
          is_active?: boolean
          is_shared?: boolean
          name?: string
          owner_id?: string | null
          subject?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "email_templates_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      exchange_rates: {
        Row: {
          created_by: string | null
          currency: string
          fetched_at: string
          rate: number
          source: string
          valid_from: string
          valid_to: string | null
        }
        Insert: {
          created_by?: string | null
          currency: string
          fetched_at?: string
          rate: number
          source?: string
          valid_from: string
          valid_to?: string | null
        }
        Update: {
          created_by?: string | null
          currency?: string
          fetched_at?: string
          rate?: number
          source?: string
          valid_from?: string
          valid_to?: string | null
        }
        Relationships: [
        ]
      }
      external_links: {
        Row: {
          etag: string | null
          external_id: string
          external_updated_at: string | null
          id: string
          kind: string
          object: string
          origin: string
          provider: string
          record_id: string
          synced_at: string
          user_id: string
          web_url: string | null
        }
        Insert: {
          etag?: string | null
          external_id: string
          external_updated_at?: string | null
          id?: string
          kind: string
          object: string
          origin?: string
          provider?: string
          record_id: string
          synced_at?: string
          user_id?: string
          web_url?: string | null
        }
        Update: {
          etag?: string | null
          external_id?: string
          external_updated_at?: string | null
          id?: string
          kind?: string
          object?: string
          origin?: string
          provider?: string
          record_id?: string
          synced_at?: string
          user_id?: string
          web_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "external_links_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      field_history: {
        Row: {
          changed_at: string
          changed_by: string | null
          field: string
          id: number
          new_value: string | null
          object: string
          old_value: string | null
          operation: string
          record_id: string
        }
        Insert: {
          changed_at?: string
          changed_by?: string | null
          field: string
          id?: number
          new_value?: string | null
          object: string
          old_value?: string | null
          operation?: string
          record_id: string
        }
        Update: {
          changed_at?: string
          changed_by?: string | null
          field?: string
          id?: number
          new_value?: string | null
          object?: string
          old_value?: string | null
          operation?: string
          record_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "field_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      forecast_adjustments: {
        Row: {
          adjusted_by: string | null
          amount: number
          created_at: string
          id: string
          note: string | null
          period_start: string
          period_type: string
          updated_at: string
          user_id: string
        }
        Insert: {
          adjusted_by?: string | null
          amount: number
          created_at?: string
          id?: string
          note?: string | null
          period_start: string
          period_type: string
          updated_at?: string
          user_id: string
        }
        Update: {
          adjusted_by?: string | null
          amount?: number
          created_at?: string
          id?: string
          note?: string | null
          period_start?: string
          period_type?: string
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "forecast_adjustments_adjusted_by_fkey"
            columns: ["adjusted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "forecast_adjustments_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      forecast_cache: {
        Row: {
          created_at: string
          key: string
          result: Json
          version: number
        }
        Insert: {
          created_at?: string
          key: string
          result: Json
          version: number
        }
        Update: {
          created_at?: string
          key?: string
          result?: Json
          version?: number
        }
        Relationships: [
        ]
      }
      forecast_cache_version: {
        Row: {
          id: boolean
          version: number
        }
        Insert: {
          id?: boolean
          version?: number
        }
        Update: {
          id?: boolean
          version?: number
        }
        Relationships: [
        ]
      }
      forecast_snapshot_items: {
        Row: {
          amount: number
          bucket: string
          opportunity_id: string
          period_start: string
          period_type: string
          taken_on: string
          user_id: string
        }
        Insert: {
          amount?: number
          bucket: string
          opportunity_id: string
          period_start: string
          period_type: string
          taken_on: string
          user_id: string
        }
        Update: {
          amount?: number
          bucket?: string
          opportunity_id?: string
          period_start?: string
          period_type?: string
          taken_on?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "forecast_snapshot_items_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "forecast_snapshot_items_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      forecast_snapshots: {
        Row: {
          adjustment: number | null
          best_case: number
          closed: number
          commit_amount: number
          id: string
          open_count: number
          period_start: string
          period_type: string
          pipeline: number
          quota: number | null
          taken_at: string
          taken_on: string
          user_id: string
        }
        Insert: {
          adjustment?: number | null
          best_case?: number
          closed?: number
          commit_amount?: number
          id?: string
          open_count?: number
          period_start: string
          period_type: string
          pipeline?: number
          quota?: number | null
          taken_at?: string
          taken_on: string
          user_id: string
        }
        Update: {
          adjustment?: number | null
          best_case?: number
          closed?: number
          commit_amount?: number
          id?: string
          open_count?: number
          period_start?: string
          period_type?: string
          pipeline?: number
          quota?: number | null
          taken_at?: string
          taken_on?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "forecast_snapshots_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      forecast_stat_dismissals: {
        Row: {
          amount: number | null
          created_at: string
          created_by: string | null
          mode: string
          month_start: string
          note: string | null
          placed_at: number | null
          stat_amount: number | null
          unit_key: string
        }
        Insert: {
          amount?: number | null
          created_at?: string
          created_by?: string | null
          mode?: string
          month_start: string
          note?: string | null
          placed_at?: number | null
          stat_amount?: number | null
          unit_key: string
        }
        Update: {
          amount?: number | null
          created_at?: string
          created_by?: string | null
          mode?: string
          month_start?: string
          note?: string | null
          placed_at?: number | null
          stat_amount?: number | null
          unit_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "forecast_stat_dismissals_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      forecast_stat_pauses: {
        Row: {
          created_at: string
          created_by: string | null
          note: string | null
          paused_on: string
          unit_key: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          note?: string | null
          paused_on?: string
          unit_key: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          note?: string | null
          paused_on?: string
          unit_key?: string
        }
        Relationships: [
          {
            foreignKeyName: "forecast_stat_pauses_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      import_jobs: {
        Row: {
          created: number
          created_at: string
          created_by: string | null
          errors: Json
          file_name: string | null
          id: string
          match_field: string | null
          mode: string
          object: string
          skipped: number
          total: number
          updated: number
        }
        Insert: {
          created?: number
          created_at?: string
          created_by?: string | null
          errors?: Json
          file_name?: string | null
          id?: string
          match_field?: string | null
          mode?: string
          object: string
          skipped?: number
          total?: number
          updated?: number
        }
        Update: {
          created?: number
          created_at?: string
          created_by?: string | null
          errors?: Json
          file_name?: string | null
          id?: string
          match_field?: string | null
          mode?: string
          object?: string
          skipped?: number
          total?: number
          updated?: number
        }
        Relationships: [
          {
            foreignKeyName: "import_jobs_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      integration_settings: {
        Row: {
          key: string
          updated_at: string
          updated_by: string | null
          value: Json
        }
        Insert: {
          key: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Update: {
          key?: string
          updated_at?: string
          updated_by?: string | null
          value?: Json
        }
        Relationships: [
          {
            foreignKeyName: "integration_settings_updated_by_fkey"
            columns: ["updated_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      leads: {
        Row: {
          annual_revenue: number | null
          business_unit: string
          campaign_id: string | null
          city: string | null
          company: string
          converted_account_id: string | null
          converted_at: string | null
          converted_contact_id: string | null
          converted_opportunity_id: string | null
          country: string | null
          created_at: string
          created_by: string | null
          custom_fields: Json
          description: string | null
          email: string | null
          employees: number | null
          first_name: string | null
          full_name: string | null
          id: string
          industry: string | null
          is_converted: boolean
          is_demo: boolean
          last_name: string
          lead_source: string | null
          market: string | null
          mobile: string | null
          owner_id: string | null
          phone: string | null
          rating: string | null
          salutation: string | null
          segment: string | null
          state: string | null
          status: string
          street: string | null
          title: string | null
          updated_at: string
          website: string | null
          zone: string | null
        }
        Insert: {
          annual_revenue?: number | null
          business_unit?: string
          campaign_id?: string | null
          city?: string | null
          company: string
          converted_account_id?: string | null
          converted_at?: string | null
          converted_contact_id?: string | null
          converted_opportunity_id?: string | null
          country?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          email?: string | null
          employees?: number | null
          first_name?: string | null
          full_name?: never
          id?: string
          industry?: string | null
          is_converted?: boolean
          is_demo?: boolean
          last_name: string
          lead_source?: string | null
          market?: string | null
          mobile?: string | null
          owner_id?: string | null
          phone?: string | null
          rating?: string | null
          salutation?: string | null
          segment?: string | null
          state?: string | null
          status?: string
          street?: string | null
          title?: string | null
          updated_at?: string
          website?: string | null
          zone?: string | null
        }
        Update: {
          annual_revenue?: number | null
          business_unit?: string
          campaign_id?: string | null
          city?: string | null
          company?: string
          converted_account_id?: string | null
          converted_at?: string | null
          converted_contact_id?: string | null
          converted_opportunity_id?: string | null
          country?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          email?: string | null
          employees?: number | null
          first_name?: string | null
          full_name?: never
          id?: string
          industry?: string | null
          is_converted?: boolean
          is_demo?: boolean
          last_name?: string
          lead_source?: string | null
          market?: string | null
          mobile?: string | null
          owner_id?: string | null
          phone?: string | null
          rating?: string | null
          salutation?: string | null
          segment?: string | null
          state?: string | null
          status?: string
          street?: string | null
          title?: string | null
          updated_at?: string
          website?: string | null
          zone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "leads_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_converted_account_id_fkey"
            columns: ["converted_account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_converted_contact_id_fkey"
            columns: ["converted_contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_converted_opportunity_id_fkey"
            columns: ["converted_opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "leads_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      list_views: {
        Row: {
          created_at: string
          definition: Json
          id: string
          is_pinned: boolean
          is_shared: boolean
          name: string
          object: string
          owner_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          definition?: Json
          id?: string
          is_pinned?: boolean
          is_shared?: boolean
          name: string
          object: string
          owner_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          definition?: Json
          id?: string
          is_pinned?: boolean
          is_shared?: boolean
          name?: string
          object?: string
          owner_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "list_views_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_activity: {
        Row: {
          created_at: string
          id: number
          is_change: boolean
          object: string | null
          record_id: string | null
          summary: string | null
          token_id: string | null
          tool: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: number
          is_change?: boolean
          object?: string | null
          record_id?: string | null
          summary?: string | null
          token_id?: string | null
          tool: string
          user_id?: string
        }
        Update: {
          created_at?: string
          id?: number
          is_change?: boolean
          object?: string | null
          record_id?: string | null
          summary?: string | null
          token_id?: string | null
          tool?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_activity_token_id_fkey"
            columns: ["token_id"]
            isOneToOne: false
            referencedRelation: "mcp_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_activity_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_confirmations: {
        Row: {
          args_hash: string
          created_at: string
          expires_at: string
          id: string
          summary: string
          token_id: string | null
          tool: string
          used_at: string | null
          user_id: string
        }
        Insert: {
          args_hash: string
          created_at?: string
          expires_at?: string
          id?: string
          summary: string
          token_id?: string | null
          tool: string
          used_at?: string | null
          user_id?: string
        }
        Update: {
          args_hash?: string
          created_at?: string
          expires_at?: string
          id?: string
          summary?: string
          token_id?: string | null
          tool?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_confirmations_token_id_fkey"
            columns: ["token_id"]
            isOneToOne: false
            referencedRelation: "mcp_tokens"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_confirmations_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      mcp_tokens: {
        Row: {
          created_at: string
          expires_at: string | null
          grant_id: string | null
          id: string
          last_used_at: string | null
          name: string
          revoked_at: string | null
          scope: string
          token_hash: string
          token_prefix: string
          user_id: string
        }
        Insert: {
          created_at?: string
          expires_at?: string | null
          grant_id?: string | null
          id?: string
          last_used_at?: string | null
          name: string
          revoked_at?: string | null
          scope?: string
          token_hash: string
          token_prefix: string
          user_id?: string
        }
        Update: {
          created_at?: string
          expires_at?: string | null
          grant_id?: string | null
          id?: string
          last_used_at?: string | null
          name?: string
          revoked_at?: string | null
          scope?: string
          token_hash?: string
          token_prefix?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "mcp_tokens_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "oauth_grants"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "mcp_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      meeting_attendees: {
        Row: {
          activity_id: string
          contact_id: string
        }
        Insert: {
          activity_id: string
          contact_id: string
        }
        Update: {
          activity_id?: string
          contact_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "meeting_attendees_activity_id_fkey"
            columns: ["activity_id"]
            isOneToOne: false
            referencedRelation: "meeting_minutes"
            referencedColumns: ["activity_id"]
          },
          {
            foreignKeyName: "meeting_attendees_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      meeting_commitments: {
        Row: {
          activity_id: string
          assignee_id: string | null
          description: string
          done_at: string | null
          due_date: string | null
          id: string
          opportunity_id: string | null
          responsible: string
          sort_order: number
          task_activity_id: string | null
        }
        Insert: {
          activity_id: string
          assignee_id?: string | null
          description: string
          done_at?: string | null
          due_date?: string | null
          id?: string
          opportunity_id?: string | null
          responsible?: string
          sort_order?: number
          task_activity_id?: string | null
        }
        Update: {
          activity_id?: string
          assignee_id?: string | null
          description?: string
          done_at?: string | null
          due_date?: string | null
          id?: string
          opportunity_id?: string | null
          responsible?: string
          sort_order?: number
          task_activity_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meeting_commitments_activity_id_fkey"
            columns: ["activity_id"]
            isOneToOne: false
            referencedRelation: "meeting_minutes"
            referencedColumns: ["activity_id"]
          },
          {
            foreignKeyName: "meeting_commitments_assignee_id_fkey"
            columns: ["assignee_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meeting_commitments_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meeting_commitments_task_activity_id_fkey"
            columns: ["task_activity_id"]
            isOneToOne: false
            referencedRelation: "activities"
            referencedColumns: ["id"]
          },
        ]
      }
      meeting_minutes: {
        Row: {
          activity_id: string
          context: string | null
          created_at: string
          finished_at: string | null
          in_person: boolean
          objective: string | null
          offline_id: string | null
          updated_at: string
          visit_activity_id: string | null
        }
        Insert: {
          activity_id: string
          context?: string | null
          created_at?: string
          finished_at?: string | null
          in_person?: boolean
          objective?: string | null
          offline_id?: string | null
          updated_at?: string
          visit_activity_id?: string | null
        }
        Update: {
          activity_id?: string
          context?: string | null
          created_at?: string
          finished_at?: string | null
          in_person?: boolean
          objective?: string | null
          offline_id?: string | null
          updated_at?: string
          visit_activity_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "meeting_minutes_activity_id_fkey"
            columns: ["activity_id"]
            isOneToOne: true
            referencedRelation: "activities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "meeting_minutes_visit_activity_id_fkey"
            columns: ["visit_activity_id"]
            isOneToOne: false
            referencedRelation: "activities"
            referencedColumns: ["id"]
          },
        ]
      }
      ms365_connections: {
        Row: {
          access_token_enc: string
          connected_at: string
          display_name: string | null
          email: string | null
          expires_at: string
          last_sync_at: string | null
          last_sync_summary: string | null
          ms_user_id: string | null
          refresh_token_enc: string
          scopes: string | null
          settings: Json
          user_id: string
        }
        Insert: {
          access_token_enc: string
          connected_at?: string
          display_name?: string | null
          email?: string | null
          expires_at: string
          last_sync_at?: string | null
          last_sync_summary?: string | null
          ms_user_id?: string | null
          refresh_token_enc: string
          scopes?: string | null
          settings?: Json
          user_id?: string
        }
        Update: {
          access_token_enc?: string
          connected_at?: string
          display_name?: string | null
          email?: string | null
          expires_at?: string
          last_sync_at?: string | null
          last_sync_summary?: string | null
          ms_user_id?: string | null
          refresh_token_enc?: string
          scopes?: string | null
          settings?: Json
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "ms365_connections_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: true
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          body: string | null
          created_at: string
          created_by: string | null
          dedupe_key: string | null
          id: string
          is_read: boolean
          link: string | null
          push_processed_at: string | null
          title: string
          user_id: string
        }
        Insert: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          dedupe_key?: string | null
          id?: string
          is_read?: boolean
          link?: string | null
          push_processed_at?: string | null
          title: string
          user_id: string
        }
        Update: {
          body?: string | null
          created_at?: string
          created_by?: string | null
          dedupe_key?: string | null
          id?: string
          is_read?: boolean
          link?: string | null
          push_processed_at?: string | null
          title?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_clients: {
        Row: {
          created_at: string
          id: string
          name: string
          redirect_uris: string[]
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          redirect_uris: string[]
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          redirect_uris?: string[]
        }
        Relationships: [
        ]
      }
      oauth_codes: {
        Row: {
          client_id: string
          code_challenge: string
          code_hash: string
          expires_at: string
          redirect_uri: string
          resource: string | null
          scope: string
          used_at: string | null
          user_id: string
        }
        Insert: {
          client_id: string
          code_challenge: string
          code_hash: string
          expires_at?: string
          redirect_uri: string
          resource?: string | null
          scope: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          client_id?: string
          code_challenge?: string
          code_hash?: string
          expires_at?: string
          redirect_uri?: string
          resource?: string | null
          scope?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_codes_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "oauth_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oauth_codes_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_grants: {
        Row: {
          client_id: string
          created_at: string
          id: string
          last_used_at: string | null
          revoked_at: string | null
          scope: string
          user_id: string
        }
        Insert: {
          client_id: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          revoked_at?: string | null
          scope: string
          user_id: string
        }
        Update: {
          client_id?: string
          created_at?: string
          id?: string
          last_used_at?: string | null
          revoked_at?: string | null
          scope?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "oauth_grants_client_id_fkey"
            columns: ["client_id"]
            isOneToOne: false
            referencedRelation: "oauth_clients"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "oauth_grants_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      oauth_refresh_tokens: {
        Row: {
          created_at: string
          expires_at: string
          grant_id: string
          token_hash: string
          used_at: string | null
        }
        Insert: {
          created_at?: string
          expires_at?: string
          grant_id: string
          token_hash: string
          used_at?: string | null
        }
        Update: {
          created_at?: string
          expires_at?: string
          grant_id?: string
          token_hash?: string
          used_at?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "oauth_refresh_tokens_grant_id_fkey"
            columns: ["grant_id"]
            isOneToOne: false
            referencedRelation: "oauth_grants"
            referencedColumns: ["id"]
          },
        ]
      }
      opportunities: {
        Row: {
          account_id: string | null
          amount: number
          business_unit: string
          campaign_id: string | null
          close_date: string
          closed_at: string | null
          contact_id: string | null
          created_at: string
          created_by: string | null
          currency: string
          custom_fields: Json
          delivery_address: string | null
          delivery_city: string | null
          description: string | null
          estimated_delivery_date: string | null
          exchange_rate: number | null
          expected_revenue: number | null
          forecast_category: string
          foreign_amount: number | null
          id: string
          is_closed: boolean
          is_demo: boolean
          is_won: boolean
          lead_source: string | null
          loss_reason: string | null
          name: string
          next_step: string | null
          opportunity_type: string | null
          owner_id: string | null
          parent_opportunity_id: string | null
          pipeline_id: string
          price_book_id: string | null
          probability: number
          project_segment: string | null
          quotes_review_task_id: string | null
          sale_type: string
          stage_changed_at: string
          stage_id: string
          updated_at: string
        }
        Insert: {
          account_id?: string | null
          amount?: number
          business_unit?: string
          campaign_id?: string | null
          close_date?: string
          closed_at?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          custom_fields?: Json
          delivery_address?: string | null
          delivery_city?: string | null
          description?: string | null
          estimated_delivery_date?: string | null
          exchange_rate?: number | null
          expected_revenue?: never
          forecast_category?: string
          foreign_amount?: number | null
          id?: string
          is_closed?: boolean
          is_demo?: boolean
          is_won?: boolean
          lead_source?: string | null
          loss_reason?: string | null
          name: string
          next_step?: string | null
          opportunity_type?: string | null
          owner_id?: string | null
          parent_opportunity_id?: string | null
          pipeline_id: string
          price_book_id?: string | null
          probability?: number
          project_segment?: string | null
          quotes_review_task_id?: string | null
          sale_type?: string
          stage_changed_at?: string
          stage_id: string
          updated_at?: string
        }
        Update: {
          account_id?: string | null
          amount?: number
          business_unit?: string
          campaign_id?: string | null
          close_date?: string
          closed_at?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          custom_fields?: Json
          delivery_address?: string | null
          delivery_city?: string | null
          description?: string | null
          estimated_delivery_date?: string | null
          exchange_rate?: number | null
          expected_revenue?: never
          forecast_category?: string
          foreign_amount?: number | null
          id?: string
          is_closed?: boolean
          is_demo?: boolean
          is_won?: boolean
          lead_source?: string | null
          loss_reason?: string | null
          name?: string
          next_step?: string | null
          opportunity_type?: string | null
          owner_id?: string | null
          parent_opportunity_id?: string | null
          pipeline_id?: string
          price_book_id?: string | null
          probability?: number
          project_segment?: string | null
          quotes_review_task_id?: string | null
          sale_type?: string
          stage_changed_at?: string
          stage_id?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "opportunities_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_campaign_id_fkey"
            columns: ["campaign_id"]
            isOneToOne: false
            referencedRelation: "campaigns"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_parent_opportunity_id_fkey"
            columns: ["parent_opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_pipeline_id_fkey"
            columns: ["pipeline_id"]
            isOneToOne: false
            referencedRelation: "pipelines"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_price_book_id_fkey"
            columns: ["price_book_id"]
            isOneToOne: false
            referencedRelation: "price_books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_quotes_review_task_id_fkey"
            columns: ["quotes_review_task_id"]
            isOneToOne: false
            referencedRelation: "activities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunities_stage_id_fkey"
            columns: ["stage_id"]
            isOneToOne: false
            referencedRelation: "pipeline_stages"
            referencedColumns: ["id"]
          },
        ]
      }
      opportunity_snapshots: {
        Row: {
          amount: number | null
          close_date: string | null
          forecast_category: string | null
          is_closed: boolean | null
          is_won: boolean | null
          opportunity_id: string
          owner_id: string | null
          stage_id: string | null
          taken_on: string
        }
        Insert: {
          amount?: number | null
          close_date?: string | null
          forecast_category?: string | null
          is_closed?: boolean | null
          is_won?: boolean | null
          opportunity_id: string
          owner_id?: string | null
          stage_id?: string | null
          taken_on: string
        }
        Update: {
          amount?: number | null
          close_date?: string | null
          forecast_category?: string | null
          is_closed?: boolean | null
          is_won?: boolean | null
          opportunity_id?: string
          owner_id?: string | null
          stage_id?: string | null
          taken_on?: string
        }
        Relationships: [
          {
            foreignKeyName: "opportunity_snapshots_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
        ]
      }
      opportunity_splits: {
        Row: {
          created_at: string
          created_by: string | null
          id: string
          note: string | null
          opportunity_id: string
          percent: number
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          opportunity_id: string
          percent: number
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          id?: string
          note?: string | null
          opportunity_id?: string
          percent?: number
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "opportunity_splits_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_splits_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_splits_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      opportunity_stage_history: {
        Row: {
          amount: number | null
          changed_at: string
          changed_by: string | null
          from_stage_id: string | null
          id: string
          opportunity_id: string
          probability: number | null
          to_stage_id: string | null
        }
        Insert: {
          amount?: number | null
          changed_at?: string
          changed_by?: string | null
          from_stage_id?: string | null
          id?: string
          opportunity_id: string
          probability?: number | null
          to_stage_id?: string | null
        }
        Update: {
          amount?: number | null
          changed_at?: string
          changed_by?: string | null
          from_stage_id?: string | null
          id?: string
          opportunity_id?: string
          probability?: number | null
          to_stage_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "opportunity_stage_history_changed_by_fkey"
            columns: ["changed_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_stage_history_from_stage_id_fkey"
            columns: ["from_stage_id"]
            isOneToOne: false
            referencedRelation: "pipeline_stages"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_stage_history_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_stage_history_to_stage_id_fkey"
            columns: ["to_stage_id"]
            isOneToOne: false
            referencedRelation: "pipeline_stages"
            referencedColumns: ["id"]
          },
        ]
      }
      opportunity_team_members: {
        Row: {
          access: string
          created_at: string
          created_by: string | null
          id: string
          opportunity_id: string
          team_role: string
          user_id: string
        }
        Insert: {
          access?: string
          created_at?: string
          created_by?: string | null
          id?: string
          opportunity_id: string
          team_role?: string
          user_id: string
        }
        Update: {
          access?: string
          created_at?: string
          created_by?: string | null
          id?: string
          opportunity_id?: string
          team_role?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "opportunity_team_members_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_team_members_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "opportunity_team_members_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          created_at: string
          description: string | null
          discount: number
          id: string
          line_total: number | null
          order_id: string
          product_id: string | null
          quantity: number
          sort_order: number
          unit_price: number
        }
        Insert: {
          created_at?: string
          description?: string | null
          discount?: number
          id?: string
          line_total?: never
          order_id: string
          product_id?: string | null
          quantity?: number
          sort_order?: number
          unit_price?: number
        }
        Update: {
          created_at?: string
          description?: string | null
          discount?: number
          id?: string
          line_total?: never
          order_id?: string
          product_id?: string | null
          quantity?: number
          sort_order?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "order_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      orders: {
        Row: {
          account_id: string
          activated_at: string | null
          bill_to_name: string | null
          billing_address: string | null
          contact_id: string | null
          created_at: string
          created_by: string | null
          currency: string
          custom_fields: Json
          customer_po: string | null
          delivered_at: string | null
          delivery_access: string | null
          delivery_city: string | null
          delivery_floor: string | null
          delivery_point_id: string | null
          delivery_terms: string | null
          delivery_type: string | null
          description: string | null
          destination_port: string | null
          discount_total: number
          end_customer_address: string | null
          end_customer_city: string | null
          end_customer_delivery: boolean
          end_customer_name: string | null
          end_customer_tax_id: string | null
          finance_contact_id: string | null
          freight_terms: string | null
          grand_total: number
          id: string
          incoterm: string | null
          insurance_terms: string | null
          is_demo: boolean
          is_sample: boolean
          lift_service: boolean
          logistics_contact_id: string | null
          name: string
          net_total: number
          opportunity_auto: boolean
          opportunity_id: string | null
          order_date: string
          order_number: string
          order_source: string | null
          owner_id: string | null
          payment_terms: string | null
          port_of_loading: string | null
          price_book_id: string | null
          project_segment: string | null
          quote_id: string | null
          requested_delivery_date: string | null
          sale_type: string
          sap_error: string | null
          sap_quotation_entry: number | null
          sap_quotation_num: number | null
          sap_sent_at: string | null
          shipping: number
          shipping_address: string | null
          status: string
          subtotal: number
          tax: number
          tax_rate: number
          transport_type: string | null
          updated_at: string
        }
        Insert: {
          account_id: string
          activated_at?: string | null
          bill_to_name?: string | null
          billing_address?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          custom_fields?: Json
          customer_po?: string | null
          delivered_at?: string | null
          delivery_access?: string | null
          delivery_city?: string | null
          delivery_floor?: string | null
          delivery_point_id?: string | null
          delivery_terms?: string | null
          delivery_type?: string | null
          description?: string | null
          destination_port?: string | null
          discount_total?: number
          end_customer_address?: string | null
          end_customer_city?: string | null
          end_customer_delivery?: boolean
          end_customer_name?: string | null
          end_customer_tax_id?: string | null
          finance_contact_id?: string | null
          freight_terms?: string | null
          grand_total?: number
          id?: string
          incoterm?: string | null
          insurance_terms?: string | null
          is_demo?: boolean
          is_sample?: boolean
          lift_service?: boolean
          logistics_contact_id?: string | null
          name: string
          net_total?: number
          opportunity_auto?: boolean
          opportunity_id?: string | null
          order_date?: string
          order_number?: string
          order_source?: string | null
          owner_id?: string | null
          payment_terms?: string | null
          port_of_loading?: string | null
          price_book_id?: string | null
          project_segment?: string | null
          quote_id?: string | null
          requested_delivery_date?: string | null
          sale_type?: string
          sap_error?: string | null
          sap_quotation_entry?: number | null
          sap_quotation_num?: number | null
          sap_sent_at?: string | null
          shipping?: number
          shipping_address?: string | null
          status?: string
          subtotal?: number
          tax?: number
          tax_rate?: number
          transport_type?: string | null
          updated_at?: string
        }
        Update: {
          account_id?: string
          activated_at?: string | null
          bill_to_name?: string | null
          billing_address?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          custom_fields?: Json
          customer_po?: string | null
          delivered_at?: string | null
          delivery_access?: string | null
          delivery_city?: string | null
          delivery_floor?: string | null
          delivery_point_id?: string | null
          delivery_terms?: string | null
          delivery_type?: string | null
          description?: string | null
          destination_port?: string | null
          discount_total?: number
          end_customer_address?: string | null
          end_customer_city?: string | null
          end_customer_delivery?: boolean
          end_customer_name?: string | null
          end_customer_tax_id?: string | null
          finance_contact_id?: string | null
          freight_terms?: string | null
          grand_total?: number
          id?: string
          incoterm?: string | null
          insurance_terms?: string | null
          is_demo?: boolean
          is_sample?: boolean
          lift_service?: boolean
          logistics_contact_id?: string | null
          name?: string
          net_total?: number
          opportunity_auto?: boolean
          opportunity_id?: string | null
          order_date?: string
          order_number?: string
          order_source?: string | null
          owner_id?: string | null
          payment_terms?: string | null
          port_of_loading?: string | null
          price_book_id?: string | null
          project_segment?: string | null
          quote_id?: string | null
          requested_delivery_date?: string | null
          sale_type?: string
          sap_error?: string | null
          sap_quotation_entry?: number | null
          sap_quotation_num?: number | null
          sap_sent_at?: string | null
          shipping?: number
          shipping_address?: string | null
          status?: string
          subtotal?: number
          tax?: number
          tax_rate?: number
          transport_type?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_delivery_point_id_fkey"
            columns: ["delivery_point_id"]
            isOneToOne: false
            referencedRelation: "account_delivery_points"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_finance_contact_id_fkey"
            columns: ["finance_contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_logistics_contact_id_fkey"
            columns: ["logistics_contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_price_book_id_fkey"
            columns: ["price_book_id"]
            isOneToOne: false
            referencedRelation: "price_books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: true
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      perf_samples: {
        Row: {
          created_at: string
          fetch_ms: number | null
          id: number
          kind: string
          mobile: boolean | null
          net: string | null
          proxy_ms: number | null
          route: string
          total_ms: number
          ttfb_ms: number | null
          user_id: string | null
          warm_s: number | null
        }
        Insert: {
          created_at?: string
          fetch_ms?: number | null
          id?: number
          kind: string
          mobile?: boolean | null
          net?: string | null
          proxy_ms?: number | null
          route: string
          total_ms: number
          ttfb_ms?: number | null
          user_id?: string | null
          warm_s?: number | null
        }
        Update: {
          created_at?: string
          fetch_ms?: number | null
          id?: number
          kind?: string
          mobile?: boolean | null
          net?: string | null
          proxy_ms?: number | null
          route?: string
          total_ms?: number
          ttfb_ms?: number | null
          user_id?: string | null
          warm_s?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "perf_samples_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      permission_profiles: {
        Row: {
          created_at: string
          description: string | null
          id: string
          is_admin: boolean
          is_default: boolean
          name: string
          permissions: Json
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          is_admin?: boolean
          is_default?: boolean
          name: string
          permissions?: Json
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          is_admin?: boolean
          is_default?: boolean
          name?: string
          permissions?: Json
          updated_at?: string
        }
        Relationships: [
        ]
      }
      picklist_dependencies: {
        Row: {
          controlling_field: string
          created_at: string
          field: string
          object: string
        }
        Insert: {
          controlling_field: string
          created_at?: string
          field: string
          object: string
        }
        Update: {
          controlling_field?: string
          created_at?: string
          field?: string
          object?: string
        }
        Relationships: [
        ]
      }
      picklist_values: {
        Row: {
          controlling_map: Json
          controlling_values: string[]
          created_at: string
          field: string
          id: string
          is_active: boolean
          label_en: string | null
          object: string
          sort_order: number
          value: string
        }
        Insert: {
          controlling_map?: Json
          controlling_values?: string[]
          created_at?: string
          field: string
          id?: string
          is_active?: boolean
          label_en?: string | null
          object: string
          sort_order?: number
          value: string
        }
        Update: {
          controlling_map?: Json
          controlling_values?: string[]
          created_at?: string
          field?: string
          id?: string
          is_active?: boolean
          label_en?: string | null
          object?: string
          sort_order?: number
          value?: string
        }
        Relationships: [
        ]
      }
      pipeline_stages: {
        Row: {
          category: string
          color: string
          created_at: string
          forecast_category: string
          id: string
          name: string
          name_en: string | null
          pipeline_id: string
          probability: number
          sort_order: number
          stage_role: string | null
          updated_at: string
        }
        Insert: {
          category?: string
          color?: string
          created_at?: string
          forecast_category?: string
          id?: string
          name: string
          name_en?: string | null
          pipeline_id: string
          probability?: number
          sort_order?: number
          stage_role?: string | null
          updated_at?: string
        }
        Update: {
          category?: string
          color?: string
          created_at?: string
          forecast_category?: string
          id?: string
          name?: string
          name_en?: string | null
          pipeline_id?: string
          probability?: number
          sort_order?: number
          stage_role?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "pipeline_stages_pipeline_id_fkey"
            columns: ["pipeline_id"]
            isOneToOne: false
            referencedRelation: "pipelines"
            referencedColumns: ["id"]
          },
        ]
      }
      pipelines: {
        Row: {
          channel: string | null
          created_at: string
          description: string | null
          id: string
          is_active: boolean
          is_default: boolean
          market: string
          name: string
          name_en: string | null
          sort_order: number
          updated_at: string
        }
        Insert: {
          channel?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          market?: string
          name: string
          name_en?: string | null
          sort_order?: number
          updated_at?: string
        }
        Update: {
          channel?: string | null
          created_at?: string
          description?: string | null
          id?: string
          is_active?: boolean
          is_default?: boolean
          market?: string
          name?: string
          name_en?: string | null
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
        ]
      }
      price_adjustment_items: {
        Row: {
          adjustment_id: string
          new_price: number
          old_price: number
          price_book_id: string
          product_id: string
        }
        Insert: {
          adjustment_id: string
          new_price: number
          old_price: number
          price_book_id: string
          product_id: string
        }
        Update: {
          adjustment_id?: string
          new_price?: number
          old_price?: number
          price_book_id?: string
          product_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "price_adjustment_items_adjustment_id_fkey"
            columns: ["adjustment_id"]
            isOneToOne: false
            referencedRelation: "price_adjustments"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_adjustment_items_price_book_id_fkey"
            columns: ["price_book_id"]
            isOneToOne: false
            referencedRelation: "price_books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_adjustment_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      price_adjustments: {
        Row: {
          changes: Json
          created_at: string
          created_by: string | null
          filter: Json
          id: string
          note: string | null
          price_count: number
          product_count: number
          reverted_at: string | null
          reverted_by: string | null
          reverted_count: number | null
          rounding: number
        }
        Insert: {
          changes: Json
          created_at?: string
          created_by?: string | null
          filter?: Json
          id?: string
          note?: string | null
          price_count?: number
          product_count?: number
          reverted_at?: string | null
          reverted_by?: string | null
          reverted_count?: number | null
          rounding?: number
        }
        Update: {
          changes?: Json
          created_at?: string
          created_by?: string | null
          filter?: Json
          id?: string
          note?: string | null
          price_count?: number
          product_count?: number
          reverted_at?: string | null
          reverted_by?: string | null
          reverted_count?: number | null
          rounding?: number
        }
        Relationships: [
          {
            foreignKeyName: "price_adjustments_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_adjustments_reverted_by_fkey"
            columns: ["reverted_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      price_book_entries: {
        Row: {
          created_at: string
          id: string
          is_active: boolean
          price_book_id: string
          product_id: string
          unit_price: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_active?: boolean
          price_book_id: string
          product_id: string
          unit_price: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          is_active?: boolean
          price_book_id?: string
          product_id?: string
          unit_price?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "price_book_entries_price_book_id_fkey"
            columns: ["price_book_id"]
            isOneToOne: false
            referencedRelation: "price_books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "price_book_entries_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      price_books: {
        Row: {
          channel: string | null
          created_at: string
          currency: string
          description: string | null
          id: string
          is_active: boolean
          is_client_list: boolean
          is_standard: boolean
          market: string
          name: string
          updated_at: string
        }
        Insert: {
          channel?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          is_active?: boolean
          is_client_list?: boolean
          is_standard?: boolean
          market: string
          name: string
          updated_at?: string
        }
        Update: {
          channel?: string | null
          created_at?: string
          currency?: string
          description?: string | null
          id?: string
          is_active?: boolean
          is_client_list?: boolean
          is_standard?: boolean
          market?: string
          name?: string
          updated_at?: string
        }
        Relationships: [
        ]
      }
      product_glossary: {
        Row: {
          created_at: string
          english: string
          is_color: boolean
          key: string | null
          term: string
        }
        Insert: {
          created_at?: string
          english: string
          is_color?: boolean
          key?: never
          term: string
        }
        Update: {
          created_at?: string
          english?: string
          is_color?: boolean
          key?: never
          term?: string
        }
        Relationships: [
        ]
      }
      product_kit_components: {
        Row: {
          component_id: string
          created_at: string
          created_by: string | null
          id: string
          kit_id: string
          quantity: number
          sort_order: number
        }
        Insert: {
          component_id: string
          created_at?: string
          created_by?: string | null
          id?: string
          kit_id: string
          quantity?: number
          sort_order?: number
        }
        Update: {
          component_id?: string
          created_at?: string
          created_by?: string | null
          id?: string
          kit_id?: string
          quantity?: number
          sort_order?: number
        }
        Relationships: [
          {
            foreignKeyName: "product_kit_components_component_id_fkey"
            columns: ["component_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_kit_components_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "product_kit_components_kit_id_fkey"
            columns: ["kit_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
        ]
      }
      product_name_terms: {
        Row: {
          created_at: string
          display: string
          term: string
        }
        Insert: {
          created_at?: string
          display: string
          term: string
        }
        Update: {
          created_at?: string
          display?: string
          term?: string
        }
        Relationships: [
        ]
      }
      products: {
        Row: {
          available_at: string | null
          available_qty: number | null
          color: string | null
          created_at: string
          created_by: string | null
          custom_fields: Json
          description: string | null
          design: string | null
          family: string | null
          id: string
          is_active: boolean
          is_demo: boolean
          is_kit: boolean
          item_group: string | null
          name: string
          name_en: string | null
          name_en_auto: boolean
          plant: string | null
          product_code: string | null
          size: string | null
          toc_type: string | null
          unit: string
          updated_at: string
        }
        Insert: {
          available_at?: string | null
          available_qty?: number | null
          color?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          design?: string | null
          family?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          is_kit?: boolean
          item_group?: string | null
          name: string
          name_en?: string | null
          name_en_auto?: boolean
          plant?: string | null
          product_code?: string | null
          size?: string | null
          toc_type?: string | null
          unit?: string
          updated_at?: string
        }
        Update: {
          available_at?: string | null
          available_qty?: number | null
          color?: string | null
          created_at?: string
          created_by?: string | null
          custom_fields?: Json
          description?: string | null
          design?: string | null
          family?: string | null
          id?: string
          is_active?: boolean
          is_demo?: boolean
          is_kit?: boolean
          item_group?: string | null
          name?: string
          name_en?: string | null
          name_en_auto?: boolean
          plant?: string | null
          product_code?: string | null
          size?: string | null
          toc_type?: string | null
          unit?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "products_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      profiles: {
        Row: {
          avatar_url: string | null
          created_at: string
          email: string
          full_name: string
          id: string
          is_active: boolean
          manager_id: string | null
          permission_profile_id: string | null
          phone: string | null
          preferences: Json
          role_id: string | null
          title: string | null
          updated_at: string
        }
        Insert: {
          avatar_url?: string | null
          created_at?: string
          email: string
          full_name?: string
          id: string
          is_active?: boolean
          manager_id?: string | null
          permission_profile_id?: string | null
          phone?: string | null
          preferences?: Json
          role_id?: string | null
          title?: string | null
          updated_at?: string
        }
        Update: {
          avatar_url?: string | null
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          is_active?: boolean
          manager_id?: string | null
          permission_profile_id?: string | null
          phone?: string | null
          preferences?: Json
          role_id?: string | null
          title?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "profiles_manager_id_fkey"
            columns: ["manager_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_permission_profile_id_fkey"
            columns: ["permission_profile_id"]
            isOneToOne: false
            referencedRelation: "permission_profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "profiles_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      push_subscriptions: {
        Row: {
          auth: string
          created_at: string
          endpoint: string
          id: string
          last_success_at: string | null
          p256dh: string
          user_agent: string | null
          user_id: string
        }
        Insert: {
          auth: string
          created_at?: string
          endpoint: string
          id?: string
          last_success_at?: string | null
          p256dh: string
          user_agent?: string | null
          user_id?: string
        }
        Update: {
          auth?: string
          created_at?: string
          endpoint?: string
          id?: string
          last_success_at?: string | null
          p256dh?: string
          user_agent?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "push_subscriptions_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_counting: {
        Row: {
          choice: boolean | null
          counts: boolean
          quote_id: string
        }
        Insert: {
          choice?: boolean | null
          counts?: boolean
          quote_id: string
        }
        Update: {
          choice?: boolean | null
          counts?: boolean
          quote_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "quote_counting_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: true
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      quote_line_items: {
        Row: {
          created_at: string
          delivery_date: string | null
          description: string | null
          discount: number
          id: string
          line_total: number | null
          not_listed: boolean
          offline_list_price: number | null
          product_id: string | null
          quantity: number
          quote_id: string
          sort_order: number
          unit_price: number
        }
        Insert: {
          created_at?: string
          delivery_date?: string | null
          description?: string | null
          discount?: number
          id?: string
          line_total?: never
          not_listed?: boolean
          offline_list_price?: number | null
          product_id?: string | null
          quantity?: number
          quote_id: string
          sort_order?: number
          unit_price?: number
        }
        Update: {
          created_at?: string
          delivery_date?: string | null
          description?: string | null
          discount?: number
          id?: string
          line_total?: never
          not_listed?: boolean
          offline_list_price?: number | null
          product_id?: string | null
          quantity?: number
          quote_id?: string
          sort_order?: number
          unit_price?: number
        }
        Relationships: [
          {
            foreignKeyName: "quote_line_items_product_id_fkey"
            columns: ["product_id"]
            isOneToOne: false
            referencedRelation: "products"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quote_line_items_quote_id_fkey"
            columns: ["quote_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      quotes: {
        Row: {
          account_id: string | null
          approval_basis_at: string | null
          approved_discount_percent: number | null
          bill_to_name: string | null
          billing_address: string | null
          contact_id: string | null
          created_at: string
          created_by: string | null
          currency: string
          custom_fields: Json
          delivery_city: string | null
          delivery_date: string | null
          delivery_point_id: string | null
          delivery_terms: string | null
          description: string | null
          discount_percent: number | null
          discount_total: number
          end_customer_address: string | null
          end_customer_city: string | null
          end_customer_delivery: boolean
          end_customer_name: string | null
          end_customer_tax_id: string | null
          expiration_date: string | null
          grand_total: number
          id: string
          incoterm: string | null
          is_demo: boolean
          is_synced: boolean
          name: string
          net_total: number
          opportunity_id: string
          owner_id: string | null
          payment_terms: string | null
          payment_terms_manual: boolean
          price_book_id: string | null
          project_segment: string | null
          quote_number: string
          renewed_from_id: string | null
          sale_type: string
          shipping: number
          shipping_address: string | null
          shipping_manual: boolean
          split_from_id: string | null
          status: string
          subtotal: number
          tax: number
          tax_rate: number
          transport_type: string | null
          updated_at: string
          validity_days: number
        }
        Insert: {
          account_id?: string | null
          approval_basis_at?: string | null
          approved_discount_percent?: number | null
          bill_to_name?: string | null
          billing_address?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          custom_fields?: Json
          delivery_city?: string | null
          delivery_date?: string | null
          delivery_point_id?: string | null
          delivery_terms?: string | null
          description?: string | null
          discount_percent?: never
          discount_total?: number
          end_customer_address?: string | null
          end_customer_city?: string | null
          end_customer_delivery?: boolean
          end_customer_name?: string | null
          end_customer_tax_id?: string | null
          expiration_date?: string | null
          grand_total?: number
          id?: string
          incoterm?: string | null
          is_demo?: boolean
          is_synced?: boolean
          name: string
          net_total?: number
          opportunity_id: string
          owner_id?: string | null
          payment_terms?: string | null
          payment_terms_manual?: boolean
          price_book_id?: string | null
          project_segment?: string | null
          quote_number?: string
          renewed_from_id?: string | null
          sale_type?: string
          shipping?: number
          shipping_address?: string | null
          shipping_manual?: boolean
          split_from_id?: string | null
          status?: string
          subtotal?: number
          tax?: number
          tax_rate?: number
          transport_type?: string | null
          updated_at?: string
          validity_days?: number
        }
        Update: {
          account_id?: string | null
          approval_basis_at?: string | null
          approved_discount_percent?: number | null
          bill_to_name?: string | null
          billing_address?: string | null
          contact_id?: string | null
          created_at?: string
          created_by?: string | null
          currency?: string
          custom_fields?: Json
          delivery_city?: string | null
          delivery_date?: string | null
          delivery_point_id?: string | null
          delivery_terms?: string | null
          description?: string | null
          discount_percent?: never
          discount_total?: number
          end_customer_address?: string | null
          end_customer_city?: string | null
          end_customer_delivery?: boolean
          end_customer_name?: string | null
          end_customer_tax_id?: string | null
          expiration_date?: string | null
          grand_total?: number
          id?: string
          incoterm?: string | null
          is_demo?: boolean
          is_synced?: boolean
          name?: string
          net_total?: number
          opportunity_id?: string
          owner_id?: string | null
          payment_terms?: string | null
          payment_terms_manual?: boolean
          price_book_id?: string | null
          project_segment?: string | null
          quote_number?: string
          renewed_from_id?: string | null
          sale_type?: string
          shipping?: number
          shipping_address?: string | null
          shipping_manual?: boolean
          split_from_id?: string | null
          status?: string
          subtotal?: number
          tax?: number
          tax_rate?: number
          transport_type?: string | null
          updated_at?: string
          validity_days?: number
        }
        Relationships: [
          {
            foreignKeyName: "quotes_account_id_fkey"
            columns: ["account_id"]
            isOneToOne: false
            referencedRelation: "accounts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_delivery_point_id_fkey"
            columns: ["delivery_point_id"]
            isOneToOne: false
            referencedRelation: "account_delivery_points"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_opportunity_id_fkey"
            columns: ["opportunity_id"]
            isOneToOne: false
            referencedRelation: "opportunities"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_price_book_id_fkey"
            columns: ["price_book_id"]
            isOneToOne: false
            referencedRelation: "price_books"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_renewed_from_id_fkey"
            columns: ["renewed_from_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "quotes_split_from_id_fkey"
            columns: ["split_from_id"]
            isOneToOne: false
            referencedRelation: "quotes"
            referencedColumns: ["id"]
          },
        ]
      }
      record_folders: {
        Row: {
          created_at: string
          created_by: string | null
          drive_id: string
          item_id: string
          object: string
          record_id: string
          web_url: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          drive_id: string
          item_id: string
          object: string
          record_id: string
          web_url?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          drive_id?: string
          item_id?: string
          object?: string
          record_id?: string
          web_url?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "record_folders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      reports: {
        Row: {
          created_at: string
          definition: Json
          description: string | null
          folder: string
          id: string
          is_shared: boolean
          last_run_at: string | null
          name: string
          object: string
          owner_id: string | null
          updated_at: string
        }
        Insert: {
          created_at?: string
          definition?: Json
          description?: string | null
          folder?: string
          id?: string
          is_shared?: boolean
          last_run_at?: string | null
          name: string
          object: string
          owner_id?: string | null
          updated_at?: string
        }
        Update: {
          created_at?: string
          definition?: Json
          description?: string | null
          folder?: string
          id?: string
          is_shared?: boolean
          last_run_at?: string | null
          name?: string
          object?: string
          owner_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "reports_owner_id_fkey"
            columns: ["owner_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          created_at: string
          description: string | null
          id: string
          name: string
          parent_id: string | null
          share_business: boolean
          share_by_territory: boolean
          share_within: boolean
          sort_order: number
          updated_at: string
        }
        Insert: {
          created_at?: string
          description?: string | null
          id?: string
          name: string
          parent_id?: string | null
          share_business?: boolean
          share_by_territory?: boolean
          share_within?: boolean
          sort_order?: number
          updated_at?: string
        }
        Update: {
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          parent_id?: string | null
          share_business?: boolean
          share_by_territory?: boolean
          share_within?: boolean
          sort_order?: number
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "roles_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      sales_goals: {
        Row: {
          created_at: string
          created_by: string | null
          currency: string
          id: string
          metric: string
          period_start: string
          period_type: string
          target: number
          updated_at: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          metric: string
          period_start: string
          period_type: string
          target: number
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string | null
          currency?: string
          id?: string
          metric?: string
          period_start?: string
          period_type?: string
          target?: number
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sales_goals_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "sales_goals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sap_backlog: {
        Row: {
          amount: number
          base_date: string | null
          batch: string
          billing_type: string | null
          card_code: string
          customer_name: string | null
          doc_entry: number
          doc_num: string | null
          kind: string
          line_num: number
          segment: string | null
          seller: string | null
          store_code: string | null
        }
        Insert: {
          amount?: number
          base_date?: string | null
          batch: string
          billing_type?: string | null
          card_code: string
          customer_name?: string | null
          doc_entry: number
          doc_num?: string | null
          kind: string
          line_num?: number
          segment?: string | null
          seller?: string | null
          store_code?: string | null
        }
        Update: {
          amount?: number
          base_date?: string | null
          batch?: string
          billing_type?: string | null
          card_code?: string
          customer_name?: string | null
          doc_entry?: number
          doc_num?: string | null
          kind?: string
          line_num?: number
          segment?: string | null
          seller?: string | null
          store_code?: string | null
        }
        Relationships: [
        ]
      }
      sap_backlog_overrides: {
        Row: {
          created_at: string
          created_by: string | null
          doc_entry: number
          note: string | null
          source_month: string
          target_month: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          doc_entry: number
          note?: string | null
          source_month: string
          target_month: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          doc_entry?: number
          note?: string | null
          source_month?: string
          target_month?: string
        }
        Relationships: [
          {
            foreignKeyName: "sap_backlog_overrides_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sap_backlog_state: {
        Row: {
          batch: string | null
          id: boolean
          loaded_at: string | null
          row_count: number
        }
        Insert: {
          batch?: string | null
          id?: boolean
          loaded_at?: string | null
          row_count?: number
        }
        Update: {
          batch?: string | null
          id?: boolean
          loaded_at?: string | null
          row_count?: number
        }
        Relationships: [
        ]
      }
      sap_customers: {
        Row: {
          batch: string
          card_code: string
          channel: string | null
          cost_center: string | null
          name: string | null
          subgroup: string | null
          subgroup_code: string | null
          synced_at: string
          territory: string | null
          zone: string | null
        }
        Insert: {
          batch: string
          card_code: string
          channel?: string | null
          cost_center?: string | null
          name?: string | null
          subgroup?: string | null
          subgroup_code?: string | null
          synced_at?: string
          territory?: string | null
          zone?: string | null
        }
        Update: {
          batch?: string
          card_code?: string
          channel?: string | null
          cost_center?: string | null
          name?: string | null
          subgroup?: string | null
          subgroup_code?: string | null
          synced_at?: string
          territory?: string | null
          zone?: string | null
        }
        Relationships: [
        ]
      }
      sap_items: {
        Row: {
          data: Json | null
          item_code: string
          synced_at: string
        }
        Insert: {
          data?: Json | null
          item_code: string
          synced_at?: string
        }
        Update: {
          data?: Json | null
          item_code?: string
          synced_at?: string
        }
        Relationships: [
        ]
      }
      sap_partners: {
        Row: {
          card_code: string
          data: Json | null
          synced_at: string
        }
        Insert: {
          card_code: string
          data?: Json | null
          synced_at?: string
        }
        Update: {
          card_code?: string
          data?: Json | null
          synced_at?: string
        }
        Relationships: [
        ]
      }
      sap_requests: {
        Row: {
          created_at: string
          error: string | null
          finished_at: string | null
          id: string
          kind: string
          params: Json
          requested_by: string | null
          result: Json | null
          started_at: string | null
          status: string
        }
        Insert: {
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          kind: string
          params?: Json
          requested_by?: string | null
          result?: Json | null
          started_at?: string | null
          status?: string
        }
        Update: {
          created_at?: string
          error?: string | null
          finished_at?: string | null
          id?: string
          kind?: string
          params?: Json
          requested_by?: string | null
          result?: Json | null
          started_at?: string | null
          status?: string
        }
        Relationships: [
          {
            foreignKeyName: "sap_requests_requested_by_fkey"
            columns: ["requested_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sap_sales: {
        Row: {
          amount: number
          card_code: string
          channel: string | null
          customer_name: string | null
          customer_root: string | null
          family: string | null
          family_source: string | null
          id: number
          invoice: string | null
          item_group: string | null
          sale_date: string
          sale_type: string | null
          segment: string | null
          seller: string | null
          store_code: string | null
          subgroup: string | null
          territory: string | null
          zone: string | null
        }
        Insert: {
          amount: number
          card_code: string
          channel?: string | null
          customer_name?: string | null
          customer_root?: never
          family?: string | null
          family_source?: string | null
          id?: number
          invoice?: string | null
          item_group?: string | null
          sale_date: string
          sale_type?: string | null
          segment?: string | null
          seller?: string | null
          store_code?: string | null
          subgroup?: string | null
          territory?: string | null
          zone?: string | null
        }
        Update: {
          amount?: number
          card_code?: string
          channel?: string | null
          customer_name?: string | null
          customer_root?: never
          family?: string | null
          family_source?: string | null
          id?: number
          invoice?: string | null
          item_group?: string | null
          sale_date?: string
          sale_type?: string | null
          segment?: string | null
          seller?: string | null
          store_code?: string | null
          subgroup?: string | null
          territory?: string | null
          zone?: string | null
        }
        Relationships: [
        ]
      }
      sap_sales_cache: {
        Row: {
          created_at: string
          key: string
          result: Json
          version: number
        }
        Insert: {
          created_at?: string
          key: string
          result: Json
          version: number
        }
        Update: {
          created_at?: string
          key?: string
          result?: Json
          version?: number
        }
        Relationships: [
        ]
      }
      sap_sales_cache_version: {
        Row: {
          id: boolean
          version: number
        }
        Insert: {
          id?: boolean
          version?: number
        }
        Update: {
          id?: boolean
          version?: number
        }
        Relationships: [
        ]
      }
      sap_sales_months: {
        Row: {
          file_hash: string
          loaded_at: string
          month: string
          row_count: number
        }
        Insert: {
          file_hash: string
          loaded_at?: string
          month: string
          row_count?: number
        }
        Update: {
          file_hash?: string
          loaded_at?: string
          month?: string
          row_count?: number
        }
        Relationships: [
        ]
      }
      sap_sellers: {
        Row: {
          created_at: string
          seller: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          seller: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          seller?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "sap_sellers_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      sap_sync_runs: {
        Row: {
          errors: Json
          finished_at: string | null
          host: string | null
          id: string
          items: number
          ok: boolean | null
          partners: number
          started_at: string
        }
        Insert: {
          errors?: Json
          finished_at?: string | null
          host?: string | null
          id?: string
          items?: number
          ok?: boolean | null
          partners?: number
          started_at?: string
        }
        Update: {
          errors?: Json
          finished_at?: string | null
          host?: string | null
          id?: string
          items?: number
          ok?: boolean | null
          partners?: number
          started_at?: string
        }
        Relationships: [
        ]
      }
      sharing_settings: {
        Row: {
          access: string
          object: string
          updated_at: string
        }
        Insert: {
          access?: string
          object: string
          updated_at?: string
        }
        Update: {
          access?: string
          object?: string
          updated_at?: string
        }
        Relationships: [
        ]
      }
      teams_channels: {
        Row: {
          created_at: string
          id: string
          name: string
          webhook_url: string
        }
        Insert: {
          created_at?: string
          id?: string
          name: string
          webhook_url: string
        }
        Update: {
          created_at?: string
          id?: string
          name?: string
          webhook_url?: string
        }
        Relationships: [
        ]
      }
      territories: {
        Row: {
          channels: string[]
          countries: string[]
          created_at: string
          created_by: string | null
          departments: string[]
          id: string
          market: string
          notes: string | null
          user_id: string
          zone: string | null
        }
        Insert: {
          channels: string[]
          countries?: string[]
          created_at?: string
          created_by?: string | null
          departments?: string[]
          id?: string
          market: string
          notes?: string | null
          user_id: string
          zone?: string | null
        }
        Update: {
          channels?: string[]
          countries?: string[]
          created_at?: string
          created_by?: string | null
          departments?: string[]
          id?: string
          market?: string
          notes?: string | null
          user_id?: string
          zone?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "territories_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "territories_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      validation_rules: {
        Row: {
          conditions: Json
          created_at: string
          description: string | null
          error_field: string | null
          error_message: string
          id: string
          is_active: boolean
          name: string
          object: string
          updated_at: string
        }
        Insert: {
          conditions?: Json
          created_at?: string
          description?: string | null
          error_field?: string | null
          error_message: string
          id?: string
          is_active?: boolean
          name: string
          object: string
          updated_at?: string
        }
        Update: {
          conditions?: Json
          created_at?: string
          description?: string | null
          error_field?: string | null
          error_message?: string
          id?: string
          is_active?: boolean
          name?: string
          object?: string
          updated_at?: string
        }
        Relationships: [
        ]
      }
      visit_goals: {
        Row: {
          created_at: string
          created_by: string | null
          focus_line: string
          id: string
          month_start: string
          target: number
          updated_at: string
          user_id: string
        }
        Insert: {
          created_at?: string
          created_by?: string | null
          focus_line?: string
          id?: string
          month_start: string
          target: number
          updated_at?: string
          user_id: string
        }
        Update: {
          created_at?: string
          created_by?: string | null
          focus_line?: string
          id?: string
          month_start?: string
          target?: number
          updated_at?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "visit_goals_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "visit_goals_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "profiles"
            referencedColumns: ["id"]
          },
        ]
      }
      zone_places: {
        Row: {
          city: string | null
          created_at: string
          department: string
          id: string
          zone: string
        }
        Insert: {
          city?: string | null
          created_at?: string
          department: string
          id?: string
          zone: string
        }
        Update: {
          city?: string | null
          created_at?: string
          department?: string
          id?: string
          zone?: string
        }
        Relationships: [
        ]
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      account_directory: {
        Args: {
          p_query: string
          p_limit?: number
        }
        Returns: {
          name: string
          tax_id: string
          city: string
          owner_name: string
        }[]
      }
      account_point_visits: {
        Args: {
          p_account: string
        }
        Returns: {
          point_id: string
          visits: number
          last_visit: string
        }[]
      }
      add_default_team: {
        Args: {
          p_object: string
          p_id: string
        }
        Returns: number
      }
      adjusted_price: {
        Args: {
          p_price: number
          p_percent: number
          p_rounding: number
        }
        Returns: number
      }
      advance_approval: {
        Args: {
          p_request: string
          p_previous_approver: string
        }
        Returns: boolean
      }
      apply_field_updates: {
        Args: {
          p_table: string
          p_id: string
          p_updates: Json
        }
        Returns: undefined
      }
      apply_price_adjustment: {
        Args: {
          p_products: string[]
          p_changes: Json
          p_rounding?: number
          p_note?: string
          p_filter?: Json
        }
        Returns: string
      }
      backfill_exchange_rates: {
        Args: {
          p_from: string
        }
        Returns: number
      }
      billing_date: {
        Args: {
          p_delivery: string
          p_cutoff_day: number
        }
        Returns: string
      }
      branch_limited_account_ids: {
        Args: {
          p_object: string
        }
        Returns: string[]
      }
      branch_limited_lead_ids: {
        Args: never
        Returns: string[]
      }
      branch_limited_owner_ids: {
        Args: {
          p_object: string
        }
        Returns: string[]
      }
      branch_limited_reads: {
        Args: {
          p_object: string
          p_owner: string
          p_id: string
        }
        Returns: boolean
      }
      branch_owner_ids: {
        Args: {
          p_object: string
        }
        Returns: string[]
      }
      business_days: {
        Args: {
          p_from: string
          p_to: string
        }
        Returns: number
      }
      business_unit_of: {
        Args: {
          p_cost_center: string
        }
        Returns: string
      }
      can_access_owner: {
        Args: {
          p_owner: string
        }
        Returns: boolean
      }
      can_delete_record: {
        Args: {
          p_object: string
          p_owner: string
        }
        Returns: boolean
      }
      can_edit_record: {
        Args: {
          p_object: string
          p_owner: string
        }
        Returns: boolean
      }
      can_edit_team_record: {
        Args: {
          p_object: string
          p_owner: string
          p_id: string
        }
        Returns: boolean
      }
      can_manage_goal: {
        Args: {
          p_user: string
        }
        Returns: boolean
      }
      can_manage_team: {
        Args: {
          p_object: string
          p_id: string
        }
        Returns: boolean
      }
      can_read_record: {
        Args: {
          p_object: string
          p_owner: string
        }
        Returns: boolean
      }
      can_read_team_record: {
        Args: {
          p_object: string
          p_owner: string
          p_id: string
        }
        Returns: boolean
      }
      can_see_goal: {
        Args: {
          p_user: string
        }
        Returns: boolean
      }
      can_see_record: {
        Args: {
          p_object: string
          p_id: string
        }
        Returns: boolean
      }
      channel_pipeline: {
        Args: {
          p_account: string
        }
        Returns: string
      }
      channel_price_book: {
        Args: {
          p_account: string
          p_currency: string
        }
        Returns: string
      }
      claim_demo_records: {
        Args: {
          p_owner: string
        }
        Returns: undefined
      }
      clean_place: {
        Args: {
          p_country: string
          p_state: string
          p_city: string
        }
        Returns: {
          country: string
          state: string
          city: string
        }[]
      }
      condition_matches: {
        Args: {
          p_row: Json
          c: Json
        }
        Returns: boolean
      }
      conditions_match: {
        Args: {
          p_row: Json
          p_conditions: Json
        }
        Returns: boolean
      }
      conditions_without_status: {
        Args: {
          p_conditions: Json
        }
        Returns: Json
      }
      convert_lead: {
        Args: {
          p_lead: string
          p_account_id?: string
          p_account_name?: string
          p_create_opportunity?: boolean
          p_opportunity_name?: string
          p_stage_id?: string
          p_amount?: number
          p_close_date?: string
          p_owner?: string
        }
        Returns: Json
      }
      copy_default_team: {
        Args: {
          p_object: string
          p_id: string
          p_owner: string
        }
        Returns: number
      }
      create_order_from_quote: {
        Args: {
          p_quote: string
        }
        Returns: string
      }
      create_unit_sibling: {
        Args: {
          p_account: string
          p_contacts?: string[]
        }
        Returns: string
      }
      crm_dashboard: {
        Args: {
          p_from: string
          p_to: string
          p_owner?: string
          p_pipeline?: string
        }
        Returns: Json
      }
      crm_dashboard_extra: {
        Args: {
          p_from: string
          p_to: string
          p_owner?: string
        }
        Returns: Json
      }
      crm_funnels: {
        Args: {
          p_from: string
          p_to: string
          p_owner?: string
        }
        Returns: Json
      }
      customer_request_handler: {
        Args: {
          p_user: string
          p_channel: string
        }
        Returns: boolean
      }
      customer_requests_pending: {
        Args: never
        Returns: {
          id: string
          account_id: string
          account_name: string
          tax_id: string
          market: string
          channel: string
          city: string
          owner_name: string
          requested_by_name: string
          requested_at: string
          note: string
          sap_card_code: string
          duplicates: Json
          out_of_territory: boolean
          territory_owner_names: string
        }[]
      }
      decide_approval: {
        Args: {
          p_request: string
          p_approve: boolean
          p_comment?: string
        }
        Returns: undefined
      }
      default_price_book: {
        Args: {
          p_account: string
          p_currency: string
        }
        Returns: string
      }
      demo_data_counts: {
        Args: never
        Returns: Json
      }
      direct_order_needs_opportunity: {
        Args: {
          p_account: string
        }
        Returns: boolean
      }
      duplicate_pipeline: {
        Args: {
          p_pipeline: string
          p_name: string
          p_market: string
        }
        Returns: string
      }
      equivalent_stage: {
        Args: {
          p_stage: string
          p_pipeline: string
        }
        Returns: string
      }
      exchange_rate_on: {
        Args: {
          p_currency: string
          p_date?: string
        }
        Returns: number
      }
      execute_automation_actions: {
        Args: {
          p_rule: string
          p_row: Json
        }
        Returns: undefined
      }
      find_duplicates: {
        Args: {
          p_object: string
        }
        Returns: {
          id_a: string
          name_a: string
          id_b: string
          name_b: string
          reason: string
        }[]
      }
      forecast_all_rows: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          layer: string
          amount: number
          zone: string
          channel: string
          seller: string
          territory: string
          intl: boolean
          subgroup: string
          segment: string
          card_code: string
          customer_name: string
        }[]
      }
      forecast_cache_put: {
        Args: {
          p_key: string
          p_version: number
          p_result: Json
        }
        Returns: undefined
      }
      forecast_due_customers: {
        Args: {
          p_user?: string
        }
        Returns: {
          unit_key: string
          name: string
          country: string
          seller: string
          kind: string
          interval_months: number
          ticket: number
          last_month: string
          due_month: string
          ordered_month: string
          next_month: string
          status: string
          placed: number
          projected: number
          dismissals: Json
          can_adjust: boolean
          paused: boolean
          pause_note: string
        }[]
      }
      forecast_early_opportunities: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          opportunity_id: string
          name: string
          account_name: string
          owner_name: string
          stage_name: string
          probability: number
          amount: number
          forecast_date: string
        }[]
      }
      forecast_items: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user: string
        }
        Returns: {
          opportunity_id: string
          opportunity_name: string
          account_name: string
          bucket: string
          amount: number
          total: number
          first_date: string
          last_date: string
          close_date: string
        }[]
      }
      forecast_min_probability: {
        Args: never
        Returns: number
      }
      forecast_outside_customers: {
        Args: {
          p_user?: string
        }
        Returns: {
          unit_key: string
          name: string
          country: string
          seller: string
          reason: string
          first_month: string
          last_month: string
          months_since: number
          purchase_months: number
          sales_12: number
          sales_total: number
        }[]
      }
      forecast_real_breakdown: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
          p_market?: string
          p_channel?: string
        }
        Returns: {
          dimension: string
          key: string
          invoiced: number
          backlog: number
          opportunities: number
          projected: number
        }[]
      }
      forecast_real_breakdown_customers: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_dimension: string
          p_key: string
          p_user?: string
          p_top?: number
          p_market?: string
          p_channel?: string
          p_filters?: Json
        }
        Returns: {
          key: string
          name: string
          invoiced: number
          backlog: number
          opportunities: number
          projected: number
        }[]
      }
      forecast_real_bundle: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
          p_market?: string
          p_channel?: string
          p_filters?: Json
        }
        Returns: Json
      }
      forecast_real_bundle_calc: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
          p_market?: string
          p_channel?: string
          p_filters?: Json
        }
        Returns: Json
      }
      forecast_real_days: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          day: string
          invoiced: number
          orders: number
          deliveries: number
          opportunities: number
          projected: number
        }[]
      }
      forecast_real_rows: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          layer: string
          amount: number
          zone: string
          channel: string
          seller: string
          territory: string
          intl: boolean
          subgroup: string
          segment: string
          card_code: string
          customer_name: string
          day: string
          kind: string
        }[]
      }
      forecast_row_matches: {
        Args: {
          p_filters: Json
          p_skip: string
          p_layer: string
          p_zone: string
          p_channel: string
          p_seller: string
          p_territory: string
          p_intl: boolean
          p_subgroup: string
          p_segment: string
        }
        Returns: boolean
      }
      forecast_shift_candidates: {
        Args: {
          p_user?: string
        }
        Returns: {
          doc_entry: number
          doc_num: string
          customer_name: string
          seller: string
          channel: string
          segment: string
          source_month: string
          amount: number
          line_count: number
          sap_first: string
          sap_last: string
          target_month: string
          note: string
          adjusted_by: string
          adjusted_at: string
          can_adjust: boolean
        }[]
      }
      forecast_stale_backlog: {
        Args: {
          p_user?: string
        }
        Returns: {
          kind: string
          doc_num: string
          customer_name: string
          seller: string
          amount: number
          overdue_days: number
          due_date: string
        }[]
      }
      forecast_stat_for_order: {
        Args: {
          p_doc_entry: number
          p_month: string
        }
        Returns: {
          unit_key: string
          name: string
          month_start: string
          placed: number
          projected: number
          ticket: number
          confirm_mode: string
        }[]
      }
      forecast_stat_horizon: {
        Args: never
        Returns: number
      }
      forecast_stat_intl_plan: {
        Args: never
        Returns: {
          unit_key: string
          unit_name: string
          kind: string
          interval_months: number
          ticket: number
          last_month: string
          due_month: string
          ordered_month: string
          next_month: string
          month_start: string
          base: number
          placed: number
          amount: number
          dismissed: boolean
          dismiss_note: string
          confirm_mode: string
          confirm_amount: number
          stat_amount: number
          paused: boolean
          pause_note: string
        }[]
      }
      forecast_stat_min_months: {
        Args: never
        Returns: number
      }
      forecast_stat_rows: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          month_start: string
          unit_key: string
          unit_name: string
          pooled: boolean
          channel: string
          zone: string
          seller: string
          territory: string
          subgroup: string
          base: number
          placed: number
          amount: number
        }[]
      }
      forecast_stat_units: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          key: string
          name: string
          pooled: boolean
          channel: string
          months: number
          base: number
          placed: number
          projected: number
        }[]
      }
      forecast_stat_window: {
        Args: never
        Returns: number
      }
      forecast_summary: {
        Args: {
          p_period_type: string
          p_period_start: string
        }
        Returns: {
          user_id: string
          user_name: string
          closed: number
          commit_amount: number
          best_case: number
          pipeline: number
          open_count: number
          quota: number
          adjustment: number
          adjustment_note: string
          can_adjust: boolean
        }[]
      }
      forecast_trend: {
        Args: {
          p_period_type: string
          p_period_start: string
          p_user?: string
        }
        Returns: {
          taken_on: string
          closed: number
          commit_amount: number
          best_case: number
          pipeline: number
          quota: number
          forecast: number
        }[]
      }
      forecast_undated_opportunities: {
        Args: {
          p_user?: string
        }
        Returns: {
          opportunity_id: string
          name: string
          account_name: string
          owner_name: string
          stage_name: string
          amount: number
          close_date: string
        }[]
      }
      format_address: {
        Args: {
          p_street: string
          p_city: string
          p_state: string
          p_country: string
        }
        Returns: string
      }
      fuzzy_search_ids: {
        Args: {
          p_object: string
          p_term: string
          p_limit?: number
        }
        Returns: string[]
      }
      generate_alerts: {
        Args: never
        Returns: number
      }
      global_search: {
        Args: {
          p_query: string
          p_limit?: number
        }
        Returns: {
          object: string
          id: string
          title: string
          subtitle: string
        }[]
      }
      goal_period_end: {
        Args: {
          p_type: string
          p_start: string
        }
        Returns: string
      }
      goal_progress: {
        Args: {
          p_period_type: string
          p_period_start: string
        }
        Returns: {
          goal_id: string
          user_id: string
          user_name: string
          metric: string
          target: number
          actual: number
          period_end: string
          currency: string
          target_cop: number
          actual_cop: number
          budget_rate: number
        }[]
      }
      has_perm: {
        Args: {
          p_object: string
          p_action: string
        }
        Returns: boolean
      }
      is_admin: {
        Args: never
        Returns: boolean
      }
      is_own_delivery_address: {
        Args: {
          p_account: string
          p_address: string
        }
        Returns: boolean
      }
      is_own_delivery_city: {
        Args: {
          p_account: string
          p_city: string
        }
        Returns: boolean
      }
      is_record_locked: {
        Args: {
          p_object: string
          p_id: string
        }
        Returns: boolean
      }
      is_sap_agent: {
        Args: never
        Returns: boolean
      }
      jsonb_texts: {
        Args: {
          p: Json
        }
        Returns: string[]
      }
      jsonb_to_date: {
        Args: {
          p: Json
        }
        Returns: string
      }
      mark_automation_run: {
        Args: {
          p_rule: string
        }
        Returns: undefined
      }
      market_currency: {
        Args: {
          p_market: string
        }
        Returns: string
      }
      market_of: {
        Args: {
          p_market: string
        }
        Returns: string
      }
      mcp_resolve_token: {
        Args: {
          p_hash: string
        }
        Returns: {
          token_id: string
          user_id: string
          email: string
          scope: string
        }[]
      }
      meeting_commitment_done: {
        Args: {
          p_commitment: string
          p_done: boolean
        }
        Returns: undefined
      }
      meeting_finish: {
        Args: {
          p_activity: string
          p_minutes: Json
        }
        Returns: string[]
      }
      meeting_finish_offline: {
        Args: {
          p_activity: string
          p_minutes: Json
          p_started: string
          p_finished: string
          p_client: string
        }
        Returns: string[]
      }
      meeting_for_minutes: {
        Args: {
          p_activity: string
        }
        Returns: string
      }
      meeting_save_draft: {
        Args: {
          p_activity: string
          p_minutes: Json
        }
        Returns: undefined
      }
      meeting_start: {
        Args: {
          p_activity: string
        }
        Returns: string
      }
      meeting_write_minutes: {
        Args: {
          p_a: string
          p_minutes: Json
        }
        Returns: undefined
      }
      merge_records: {
        Args: {
          p_object: string
          p_master: string
          p_duplicate: string
        }
        Returns: string
      }
      missing_pipeline_message: {
        Args: {
          p_account: string
        }
        Returns: string
      }
      missing_price_book_message: {
        Args: {
          p_account: string
        }
        Returns: string
      }
      move_opportunity_to_sibling: {
        Args: {
          p_opp: string
        }
        Returns: string
      }
      my_permissions: {
        Args: never
        Returns: Json
      }
      my_price_scopes: {
        Args: never
        Returns: {
          market: string
          channel: string
        }[]
      }
      my_share_departments: {
        Args: never
        Returns: string[]
      }
      normalize_address: {
        Args: {
          p_text: string
        }
        Returns: string
      }
      normalize_name: {
        Args: {
          p_text: string
        }
        Returns: string
      }
      normalize_product_name: {
        Args: {
          p_text: string
        }
        Returns: string
      }
      normalize_text: {
        Args: {
          p: string
        }
        Returns: string
      }
      notify_owner_and_manager: {
        Args: {
          p_owner: string
          p_title: string
          p_body: string
          p_link: string
        }
        Returns: undefined
      }
      notify_user: {
        Args: {
          p_user: string
          p_title: string
          p_body?: string
          p_link?: string
        }
        Returns: string
      }
      oauth_client_info: {
        Args: {
          p_client: string
        }
        Returns: {
          name: string
          redirect_uris: string[]
        }[]
      }
      oauth_create_code: {
        Args: {
          p_client: string
          p_redirect_uri: string
          p_code_challenge: string
          p_scope: string
          p_resource: string
          p_code_hash: string
        }
        Returns: undefined
      }
      oauth_exchange_code: {
        Args: {
          p_code_hash: string
          p_client: string
          p_redirect_uri: string
          p_challenge: string
          p_access_hash: string
          p_access_prefix: string
          p_refresh_hash: string
        }
        Returns: {
          scope: string
          expires_in: number
        }[]
      }
      oauth_refresh: {
        Args: {
          p_refresh_hash: string
          p_client: string
          p_access_hash: string
          p_access_prefix: string
          p_new_refresh_hash: string
        }
        Returns: {
          scope: string
          expires_in: number
        }[]
      }
      oauth_register_client: {
        Args: {
          p_name: string
          p_redirect_uris: string[]
        }
        Returns: string
      }
      offline_snapshot: {
        Args: never
        Returns: Json
      }
      opportunity_advance_to_role: {
        Args: {
          p_opp: string
          p_role: string
        }
        Returns: undefined
      }
      opportunity_counting_log: {
        Args: {
          p_opp: string
          p_before: string[]
        }
        Returns: undefined
      }
      opportunity_counting_state: {
        Args: {
          p_opp: string
        }
        Returns: string[]
      }
      opportunity_follow_market: {
        Args: {
          p_opp: string
        }
        Returns: undefined
      }
      opportunity_mark_quotes: {
        Args: {
          p_opp: string
          p_quotes: string[]
        }
        Returns: undefined
      }
      opportunity_mark_quotes_apply: {
        Args: {
          p_opp: string
          p_quotes: string[]
        }
        Returns: undefined
      }
      opportunity_parts_value: {
        Args: {
          p_opp: string
        }
        Returns: undefined
      }
      opportunity_schedule: {
        Args: never
        Returns: {
          opportunity_id: string
          forecast_date: string
          share: number
        }[]
      }
      opportunity_split_part: {
        Args: {
          p_opp: string
          p_quote: string
        }
        Returns: string
      }
      perf_log: {
        Args: {
          p_rows: Json
        }
        Returns: undefined
      }
      pipeline_changes: {
        Args: {
          p_since: string
          p_period_type: string
          p_period_start: string
        }
        Returns: {
          opportunity_id: string
          name: string
          owner_id: string
          is_new: boolean
          amount_before: number
          amount_after: number
          close_before: string
          close_after: string
          stage_before: string
          stage_after: string
          category_before: string
          category_after: string
          was_closed: boolean
          is_closed: boolean
          is_won: boolean
        }[]
      }
      possible_duplicates: {
        Args: {
          p_object: string
          p_name: string
          p_email?: string
          p_tax_id?: string
        }
        Returns: {
          id: string
          label: string
          owner_name: string
          can_open: boolean
        }[]
      }
      preview_price_adjustment: {
        Args: {
          p_products: string[]
          p_changes: Json
          p_rounding?: number
        }
        Returns: Json
      }
      price_book_problem: {
        Args: {
          p_book: string
          p_account: string
        }
        Returns: string
      }
      product_fold: {
        Args: {
          p_text: string
        }
        Returns: string
      }
      product_glossary_pending: {
        Args: never
        Returns: {
          word: string
          products: number
        }[]
      }
      product_parse: {
        Args: {
          p_name: string
        }
        Returns: {
          name_en: string
          color: string
        }[]
      }
      product_size_from_name: {
        Args: {
          p_name: string
        }
        Returns: string
      }
      purge_demo_data: {
        Args: never
        Returns: Json
      }
      push_claim_pending: {
        Args: {
          p_limit?: number
        }
        Returns: {
          id: string
          user_id: string
          title: string
          body: string
          link: string
        }[]
      }
      push_subscribe: {
        Args: {
          p_endpoint: string
          p_p256dh: string
          p_auth: string
          p_user_agent?: string
        }
        Returns: string
      }
      quote_is_open_part: {
        Args: {
          p_status: string
        }
        Returns: boolean
      }
      quote_line_price: {
        Args: {
          p_quote: string
          p_product: string
        }
        Returns: Json
      }
      quote_product_picker: {
        Args: {
          p_quote: string
          p_term?: string
          p_filters?: Json
          p_only_priced?: boolean
          p_limit?: number
          p_offset?: number
        }
        Returns: Json
      }
      quote_set_part_role: {
        Args: {
          p_quote: string
          p_role: string
        }
        Returns: undefined
      }
      quote_set_part_role_apply: {
        Args: {
          p_quote: string
          p_role: string
        }
        Returns: undefined
      }
      quote_status_moves_opportunity: {
        Args: {
          p_quote: string
        }
        Returns: undefined
      }
      readable_owner_ids: {
        Args: {
          p_object: string
        }
        Returns: string[]
      }
      readable_team_account_ids: {
        Args: never
        Returns: string[]
      }
      readable_team_opportunity_ids: {
        Args: {
          p_object: string
        }
        Returns: string[]
      }
      reads_all_records: {
        Args: {
          p_object: string
        }
        Returns: boolean
      }
      recalc_foreign_opportunities: {
        Args: never
        Returns: number
      }
      recalc_order: {
        Args: {
          p_order: string
        }
        Returns: undefined
      }
      recalc_quote: {
        Args: {
          p_quote: string
        }
        Returns: undefined
      }
      recall_approval: {
        Args: {
          p_request: string
        }
        Returns: undefined
      }
      record_field_text: {
        Args: {
          p_row: Json
          p_field: string
        }
        Returns: string
      }
      record_label: {
        Args: {
          p_row: Json
        }
        Returns: string
      }
      record_path: {
        Args: {
          p_object: string
        }
        Returns: string
      }
      refresh_exchange_rates: {
        Args: never
        Returns: number
      }
      refresh_product_availability: {
        Args: {
          p_product: string
        }
        Returns: undefined
      }
      renew_quote: {
        Args: {
          p_quote: string
        }
        Returns: string
      }
      resolve_customer_request: {
        Args: {
          p_request: string
          p_approve: boolean
          p_sap_card_code?: string
          p_note?: string
          p_confirm_unit?: boolean
        }
        Returns: undefined
      }
      revert_price_adjustment: {
        Args: {
          p_adjustment: string
        }
        Returns: number
      }
      run_scheduled_automations: {
        Args: never
        Returns: number
      }
      sap_account_sales: {
        Args: {
          p_account: string
        }
        Returns: {
          month: string
          amount: number
          branches: number
        }[]
      }
      sap_agent_backlog_load: {
        Args: {
          p_batch: string
          p_rows: Json
          p_last: boolean
        }
        Returns: number
      }
      sap_agent_customers_load: {
        Args: {
          p_batch: string
          p_rows: Json
          p_last: boolean
        }
        Returns: number
      }
      sap_agent_finish: {
        Args: {
          p_run: string
          p_partners: number
          p_items: number
          p_errors: Json
        }
        Returns: undefined
      }
      sap_agent_finish_request: {
        Args: {
          p_id: string
          p_result: Json
          p_error: string
        }
        Returns: undefined
      }
      sap_agent_import_customers: {
        Args: {
          p_rows: Json
          p_request?: string
          p_options?: Json
        }
        Returns: Json
      }
      sap_agent_import_products: {
        Args: {
          p_rows: Json
          p_family?: string
          p_plant?: string
        }
        Returns: Json
      }
      sap_agent_next_request: {
        Args: never
        Returns: Json
      }
      sap_agent_sales_last_date: {
        Args: never
        Returns: string
      }
      sap_agent_sales_load: {
        Args: {
          p_month: string
          p_hash: string
          p_rows: Json
          p_first: boolean
          p_last: boolean
        }
        Returns: number
      }
      sap_agent_sales_months: {
        Args: never
        Returns: Json
      }
      sap_agent_save: {
        Args: {
          p_kind: string
          p_rows: Json
        }
        Returns: number
      }
      sap_agent_start: {
        Args: {
          p_host: string
        }
        Returns: string
      }
      sap_agent_targets: {
        Args: never
        Returns: Json
      }
      sap_backlog_is_of: {
        Args: {
          p_user: string
          p_seller: string
          p_card_code: string
        }
        Returns: boolean
      }
      sap_backlog_lines: {
        Args: never
        Returns: {
          kind: string
          card_code: string
          doc_num: string
          forecast_date: string
          amount: number
          seller: string
          overdue_days: number
          customer_name: string
          base_date: string
          segment: string
          store_code: string
          doc_entry: number
          sap_date: string
          adjusted: boolean
        }[]
      }
      sap_customer_health: {
        Args: {
          p_owner?: string
          p_market?: string
          p_filters?: Json
          p_top?: number
          p_ref?: string
        }
        Returns: Json
      }
      sap_customer_health_calc: {
        Args: {
          p_owner?: string
          p_market?: string
          p_filters?: Json
          p_top?: number
          p_ref?: string
        }
        Returns: Json
      }
      sap_customer_root: {
        Args: {
          p_card_code: string
        }
        Returns: string
      }
      sap_dispatch_lag_days: {
        Args: never
        Returns: number
      }
      sap_import_place: {
        Args: {
          p_country: string
          p_state: string
          p_city: string
        }
        Returns: {
          country: string
          state: string
          city: string
        }[]
      }
      sap_is_export: {
        Args: {
          p_card_code: string
        }
        Returns: boolean
      }
      sap_is_international: {
        Args: {
          p_zone: string
          p_card_code: string
        }
        Returns: boolean
      }
      sap_item_available: {
        Args: {
          p_code: string
        }
        Returns: number
      }
      sap_match_seller: {
        Args: {
          p_seller: string
        }
        Returns: string
      }
      sap_norm: {
        Args: {
          p_text: string
        }
        Returns: string
      }
      sap_sales_branches: {
        Args: {
          p_key: string
          p_from: string
          p_to: string
          p_owner?: string
          p_market?: string
          p_filters?: Json
        }
        Returns: {
          card_code: string
          customer_name: string
          seller: string
          amount: number
          prev: number
          account_id: string
          usd: number
          prev_usd: number
        }[]
      }
      sap_sales_cache_put: {
        Args: {
          p_key: string
          p_version: number
          p_result: Json
        }
        Returns: undefined
      }
      sap_sales_can_see_owner: {
        Args: {
          p_user: string
        }
        Returns: boolean
      }
      sap_sales_country: {
        Args: {
          p_country: string
          p_from: string
          p_to: string
          p_owner?: string
          p_channels?: string[]
          p_top?: number
        }
        Returns: {
          key: string
          names: string[]
          amount: number
          branches: number
        }[]
      }
      sap_sales_country_detail: {
        Args: {
          p_country: string
          p_from: string
          p_to: string
          p_owner?: string
          p_filters?: Json
          p_top?: number
        }
        Returns: {
          key: string
          names: string[]
          amount: number
          usd: number
          branches: number
          prev: number
          prev_usd: number
        }[]
      }
      sap_sales_dashboard: {
        Args: {
          p_from: string
          p_to: string
          p_top?: number
          p_owner?: string
          p_market?: string
          p_filters?: Json
        }
        Returns: Json
      }
      sap_sales_dashboard_calc: {
        Args: {
          p_from: string
          p_to: string
          p_top?: number
          p_owner?: string
          p_market?: string
          p_filters?: Json
        }
        Returns: Json
      }
      sap_sales_family_group: {
        Args: {
          p_family: string
        }
        Returns: string
      }
      sap_sales_group: {
        Args: {
          p_key: string
          p_from: string
          p_to: string
          p_owner?: string
          p_channels?: string[]
          p_zones?: string[]
          p_market?: string
        }
        Returns: {
          card_code: string
          customer_name: string
          seller: string
          amount: number
          prev: number
          account_id: string
        }[]
      }
      sap_sales_group_label: {
        Args: {
          p_channel: string
          p_zone: string
          p_card_code: string
          p_segment: string
          p_subgroup: string
        }
        Returns: string
      }
      sap_sales_place_profile: {
        Args: {
          p_country: string
          p_zone: string
          p_from: string
          p_to: string
          p_owner?: string
          p_filters?: Json
        }
        Returns: Json
      }
      sap_sales_reference: {
        Args: {
          p_from: string
          p_to: string
        }
        Returns: {
          mode: string
          r_from: string
          r_to: string
          months: number
          available: boolean
          d_from: number
          d_to: number
        }[]
      }
      sap_sales_scope_key: {
        Args: never
        Returns: string
      }
      sap_sales_sees_all: {
        Args: never
        Returns: boolean
      }
      sap_sales_summary: {
        Args: {
          p_from: string
          p_to: string
          p_top?: number
          p_owner?: string
          p_channels?: string[]
          p_zones?: string[]
          p_market?: string
        }
        Returns: Json
      }
      sap_search_customers: {
        Args: {
          p_text: string
          p_limit?: number
        }
        Returns: {
          card_code: string
          name: string
          channel: string
          zone: string
          territory: string
          cost_center: string
          account_id: string
          account_name: string
        }[]
      }
      sap_stale_days: {
        Args: never
        Returns: number
      }
      sap_stock_warehouse: {
        Args: never
        Returns: string
      }
      save_exchange_rate: {
        Args: {
          p_currency: string
          p_from: string
          p_to: string
          p_rate: number
          p_source: string
        }
        Returns: undefined
      }
      search_key: {
        Args: {
          p_text: string
        }
        Returns: string
      }
      search_ranked: {
        Args: {
          p_object: string
          p_term: string
          p_limit?: number
        }
        Returns: {
          id: string
          rank: number
        }[]
      }
      separate_quote_delivery: {
        Args: {
          p_quote: string
          p_date: string
          p_accept?: boolean
        }
        Returns: string
      }
      set_backlog_override: {
        Args: {
          p_doc_entry: number
          p_source_month: string
          p_target_month: string
          p_note?: string
        }
        Returns: undefined
      }
      set_exchange_rate: {
        Args: {
          p_rate: number
          p_currency?: string
          p_from?: string
        }
        Returns: number
      }
      set_opportunity_splits: {
        Args: {
          p_opportunity: string
          p_splits: Json
        }
        Returns: undefined
      }
      set_stat_confirmation: {
        Args: {
          p_unit_key: string
          p_month: string
          p_mode: string
          p_amount?: number
          p_note?: string
        }
        Returns: undefined
      }
      set_stat_dismissal: {
        Args: {
          p_unit_key: string
          p_month: string
          p_dismissed: boolean
          p_note?: string
        }
        Returns: undefined
      }
      set_stat_pause: {
        Args: {
          p_unit_key: string
          p_paused: boolean
          p_note?: string
        }
        Returns: undefined
      }
      shared_contact_ids: {
        Args: never
        Returns: string[]
      }
      shares_branch_with: {
        Args: {
          p_owner: string
          p_object: string
        }
        Returns: boolean
      }
      sharing_access: {
        Args: {
          p_object: string
        }
        Returns: string
      }
      split_quote_deliveries: {
        Args: {
          p_quote: string
          p_parts: number
          p_gap_days?: number
        }
        Returns: number
      }
      submit_approval: {
        Args: {
          p_process: string
          p_record: string
          p_comment?: string
        }
        Returns: string
      }
      sync_quote: {
        Args: {
          p_quote: string
        }
        Returns: undefined
      }
      take_forecast_snapshot: {
        Args: never
        Returns: number
      }
      team_access: {
        Args: {
          p_object: string
          p_id: string
        }
        Returns: string
      }
      team_readable_account_ids: {
        Args: {
          p_object: string
        }
        Returns: string[]
      }
      territory_matches: {
        Args: {
          t: string
          p_channel: string
          p_market: string
          p_zone: string
          p_department: string
          p_country: string
        }
        Returns: boolean
      }
      territory_owners: {
        Args: {
          p_channel: string
          p_market: string
          p_zone: string
          p_department: string
          p_country: string
        }
        Returns: {
          user_id: string
          full_name: string
        }[]
      }
      to_cop: {
        Args: {
          p_amount: number
          p_currency: string
        }
        Returns: number
      }
      try_numeric: {
        Args: {
          p: string
        }
        Returns: number
      }
      user_has_system_perm: {
        Args: {
          p_user: string
          p_action: string
        }
        Returns: boolean
      }
      visible_price_books: {
        Args: never
        Returns: string[]
      }
      visit_focus_summary: {
        Args: {
          p_from: string
          p_to: string
          p_owner?: string
        }
        Returns: {
          user_id: string
          user_name: string
          focus_line: string
          visits: number
          target: number
        }[]
      }
      win_opportunity_parts: {
        Args: {
          p_opp: string
          p_quotes: string[]
        }
        Returns: string
      }
      won_stage_of: {
        Args: {
          p_pipeline: string
        }
        Returns: string
      }
      zone_for_place: {
        Args: {
          p_department: string
          p_city: string
        }
        Returns: string
      }
    }
    Enums: {
      [_ in never]: never
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type PublicSchema = Database["public"]

export type Tables<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Row"]
export type TablesInsert<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Insert"]
export type TablesUpdate<T extends keyof PublicSchema["Tables"]> = PublicSchema["Tables"][T]["Update"]
