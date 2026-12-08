output "url" {
  description = "Dashboard URL (allow a few minutes after apply for first boot)."
  value       = "http://${aws_instance.tracewell.public_dns}"
}

output "instance_id" {
  description = "EC2 instance id."
  value       = aws_instance.tracewell.id
}

# Only reveals whether a key was set, never the key itself.
output "ai_investigation_enabled" {
  description = "Whether an Anthropic API key was passed in."
  value       = nonsensitive(var.anthropic_api_key != "")
}
