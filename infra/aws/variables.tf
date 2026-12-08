variable "region" {
  description = "AWS region to deploy into."
  type        = string
  default     = "us-west-2"
}

variable "instance_type" {
  description = "EC2 instance type. t3.micro is free-tier eligible on older accounts; check your account's free tier before relying on it."
  type        = string
  default     = "t3.micro"
}

variable "key_name" {
  description = "Name of an existing EC2 key pair for SSH access. Leave null for no SSH key."
  type        = string
  default     = null
}

variable "ssh_cidr" {
  description = "CIDR allowed to SSH in, e.g. \"203.0.113.7/32\". Leave null to keep port 22 closed."
  type        = string
  default     = null
}

variable "image_owner" {
  description = "GitHub user or org that publishes the tracewell images to ghcr.io."
  type        = string
  default     = "natey17"
}

variable "image_tag" {
  description = "Image tag to deploy (\"latest\" or a commit SHA)."
  type        = string
  default     = "latest"
}

variable "anthropic_api_key" {
  description = "Leave empty to keep the AI investigation off (recommended for a public demo with no login)."
  type        = string
  default     = ""
  sensitive   = true
}

variable "anthropic_model" {
  description = "Model the investigation agent uses when a key is set."
  type        = string
  default     = "claude-sonnet-5"
}
