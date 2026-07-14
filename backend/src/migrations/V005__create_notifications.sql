-- V005: Device endpoints and notification log
CREATE TABLE device_endpoints (
  user_id      CHAR(36)     NOT NULL,
  endpoint_arn VARCHAR(512) NOT NULL,
  platform     ENUM('APNS','FCM','WEB') NOT NULL,
  created_at   TIMESTAMP    NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, endpoint_arn),
  KEY idx_user_platform (user_id, platform),
  CONSTRAINT fk_de_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE notification_log (
  id           BIGINT   NOT NULL AUTO_INCREMENT,
  post_id      BIGINT   NOT NULL,
  recipient_id CHAR(36) NOT NULL,
  sent_at      TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_post_recipient (post_id, recipient_id),
  KEY idx_recipient_sent (recipient_id, sent_at),
  CONSTRAINT fk_nl_post      FOREIGN KEY (post_id)      REFERENCES posts(id) ON DELETE CASCADE,
  CONSTRAINT fk_nl_recipient FOREIGN KEY (recipient_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
