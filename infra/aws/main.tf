# Tracewell demo on AWS: one EC2 instance running the app with Docker Compose
# (Postgres, API server, dashboard behind nginx). Sized for the AWS free tier.
#
# The AI investigation is OFF unless you pass anthropic_api_key: the demo has
# no login, so with a key set anyone could trigger paid API calls.

terraform {
  required_version = ">= 1.6"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }
}

provider "aws" {
  region = var.region

  default_tags {
    tags = {
      Project = "tracewell"
    }
  }
}

# Latest Amazon Linux 2023 image.
data "aws_ami" "al2023" {
  most_recent = true
  owners      = ["amazon"]

  filter {
    name   = "name"
    values = ["al2023-ami-2023.*-x86_64"]
  }

  filter {
    name   = "architecture"
    values = ["x86_64"]
  }
}

resource "random_password" "db" {
  length  = 32
  special = false
}

resource "aws_security_group" "tracewell" {
  name_prefix = "tracewell-"
  description = "Tracewell demo: HTTP from anywhere, SSH only from ssh_cidr"

  ingress {
    description = "HTTP"
    from_port   = 80
    to_port     = 80
    protocol    = "tcp"
    cidr_blocks = ["0.0.0.0/0"]
  }

  dynamic "ingress" {
    for_each = var.ssh_cidr == null ? [] : [var.ssh_cidr]
    content {
      description = "SSH"
      from_port   = 22
      to_port     = 22
      protocol    = "tcp"
      cidr_blocks = [ingress.value]
    }
  }

  egress {
    description = "All outbound (image pulls, package installs)"
    from_port   = 0
    to_port     = 0
    protocol    = "-1"
    cidr_blocks = ["0.0.0.0/0"]
  }

  lifecycle {
    create_before_destroy = true
  }
}

resource "aws_instance" "tracewell" {
  ami                    = data.aws_ami.al2023.id
  instance_type          = var.instance_type
  key_name               = var.key_name
  vpc_security_group_ids = [aws_security_group.tracewell.id]

  user_data = templatefile("${path.module}/user_data.sh.tftpl", {
    image_owner       = lower(var.image_owner)
    image_tag         = var.image_tag
    db_password       = random_password.db.result
    anthropic_api_key = var.anthropic_api_key
    anthropic_model   = var.anthropic_model
  })

  user_data_replace_on_change = true

  # Require IMDSv2 tokens for the instance metadata service.
  metadata_options {
    http_tokens = "required"
  }

  root_block_device {
    volume_size = 20
    volume_type = "gp3"
    encrypted   = true
  }

  tags = {
    Name = "tracewell-demo"
  }
}
