-- V001: Users table
-- Cognito 'sub' is the source of truth; this table mirrors profile data
CREATE TABLE users (
  id            CHAR(36)     NOT NULL,
  username      VARCHAR(30)  NOT NULL,
  email         VARCHAR(255) NOT NULL,
  display_name  VARCHAR(60)  DEFAULT NULL,
  avatar_url    VARCHAR(512) DEFAULT NULL,
  created_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at    TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_username (username),
  UNIQUE KEY uq_email (email),
  KEY idx_updated_at (updated_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
